/* ==========================================================
   spatial-analysis.js — A6 空间统计专题图与 HTML5 热力图引擎
   课程主线对应：
     - 异步通信（async/await + Promise.all + 超时降级）
     - Leaflet + WGS84 GeoJSON 点落面空间聚合（支持带孔洞 Polygon/MultiPolygon）
     - HTML5 Canvas 绘图（自定义热力图图层 + 涟漪脉冲动画图层，零外部热力图 CDN 依赖）
     - ECharts 在线交互图表（本地 echarts.common-5.6.0.min.js + 图数双向联动）
   统计口径严格对齐 docs/A1空间数据维护说明.md：
     - 以 unit_id 作为唯一主键聚合（不按重名 name 合并）
     - 剔除校园边界（detail_area.geojson）之外的工单
     - U0（暂定公共服务区）与 R*（归属待核碎斑）独立展示
     - 故障密度 = unique_issue_count * 10000 / area_m2（单位：件/公顷）
   ========================================================== */
(function () {
    'use strict';

    const ZONE_META = {
        Z17: { short: '教学科研(粤海北)', full: '教学科研区（粤海北区）', group: 'assigned' },
        Z10: { short: '宿舍区(粤海西南)', full: '学生宿舍区（粤海西南）', group: 'assigned' },
        Z14: { short: '宿舍区(粤海斋区)', full: '学生宿舍区（粤海斋区）', group: 'assigned' },
        Z6:  { short: '宿舍区(沧海南区)', full: '学生宿舍区（沧海南区）', group: 'assigned' },
        Z7:  { short: '教学科研(沧海)',   full: '教学科研区（沧海校区）', group: 'assigned' },
        Z15: { short: '体育区(元平馆)',   full: '体育运动区（元平馆片区）', group: 'assigned' },
        Z13: { short: '体育区(南区球场)', full: '体育运动区（南区运动场）', group: 'assigned' },
        U0:  { short: '公共服务区',       full: '公共服务与开放空间', group: 'unassigned' }
    };

    const COUNT_RAMP = ['#e0f2fe', '#7dd3fc', '#38bdf8', '#0284c7', '#1e3a8a'];
    const DENSITY_RAMP = ['#fef9c3', '#fde047', '#fb923c', '#ea580c', '#b91c1c'];

    const CAT_COLORS = {
        campus_lighting: '#f59e0b',
        campus_road: '#0284c7',
        public_facility: '#10b981',
        dorm_property: '#8b5cf6',
        water_electric: '#0ea5e9',
        campus_network: '#ec4899',
        teaching_equipment: '#84cc16',
        other: '#94a3b8'
    };

    const STATUS_COLORS = {
        unassigned: '#dc2626',
        pending: '#2873b4',
        processing: '#d97706',
        resolved: '#059669'
    };

    const state = {
        mode: 'count',          // 'count' | 'density' | 'heatmap'
        category: '',           // '' | 7 类 service_category | 'other'
        status: '',             // '' | 'open' | 'pending' | 'processing' | 'resolved'
        selectedUnitId: null,   // null = 全校
        activeMonth: null,      // null = 全部月份；否则 'YYYY-MM'
        timeMode: 'cumulative', // 'cumulative' | 'monthly'
        availableMonths: [],
        allRawIssues: [],
        indexedIssues: [],
        outsideCount: 0,
        reviewSliverArea: 0,
        reviewSliverCount: 0,
        zonesData: null,
        detailData: null,
        basemap: 'vector'
    };

    const readyCallbacks = [];
    const dataChangedCallbacks = [];
    let isReady = false;

    let map = null;
    let osmTileLayer = null;
    let vectorBackdropGroup = null;
    let zoneLayer = null;
    let issueDotsLayer = null;
    let heatmapLayer = null;
    let pulseLayer = null;
    const zoneLayerMap = new Map();

    let rankChart = null;
    let categoryChart = null;
    let monthlyChart = null;

    function escapeHtml(val) {
        const s = document.createElement('span');
        s.textContent = val === undefined || val === null ? '' : String(val);
        return s.innerHTML;
    }

    function getZoneMeta(unitId, props) {
        if (ZONE_META[unitId]) return ZONE_META[unitId];
        if (props && props.status === 'review') {
            return { short: '归属待核(' + unitId + ')', full: '边界归属待核区域（' + unitId + '）', group: 'review' };
        }
        return {
            short: (props && props.name) || unitId,
            full: (props && props.name) || unitId,
            group: (props && props.status) || 'unassigned'
        };
    }

    /* ---------------- 1. WGS84 几何运算（点落面，支持孔洞与 MultiPolygon） ---------------- */

    function pointInGeometry(pt, geom) {
        return CampusUtils.covers(pt, geom);
    }

    /* ---------------- 2. 自定义 HTML5 Canvas 热力图图层（课件第七讲 HTML5 Canvas） ---------------- */

    function createColorLUT() {
        const c = document.createElement('canvas');
        c.width = 256;
        c.height = 1;
        const ctx = c.getContext('2d');
        const g = ctx.createLinearGradient(0, 0, 256, 0);
        g.addColorStop(0.00, 'rgba(56, 189, 248, 0)');
        g.addColorStop(0.18, 'rgba(56, 189, 248, 0.55)');
        g.addColorStop(0.38, 'rgba(34, 197, 94, 0.72)');
        g.addColorStop(0.60, 'rgba(250, 204, 21, 0.85)');
        g.addColorStop(0.80, 'rgba(249, 115, 22, 0.92)');
        g.addColorStop(1.00, 'rgba(220, 38, 38, 0.96)');
        ctx.fillStyle = g;
        ctx.fillRect(0, 0, 256, 1);
        return ctx.getImageData(0, 0, 256, 1).data;
    }

    const HEAT_LUT = createColorLUT();

    const CanvasHeatmapLayer = L.Layer.extend({
        initialize: function () {
            this._points = [];
            this._visible = false;
            this._canvas = null;
            this._shadowCanvas = document.createElement('canvas');
        },
        onAdd: function (m) {
            this._map = m;
            this._canvas = L.DomUtil.create('canvas', 'leaflet-heatmap-canvas leaflet-zoom-animated');
            this._canvas.style.position = 'absolute';
            this._canvas.style.top = '0';
            this._canvas.style.left = '0';
            this._canvas.style.zIndex = '420';
            m.getPanes().overlayPane.appendChild(this._canvas);
            m.on('moveend zoomend resize', this._redraw, this);
            this._redraw();
        },
        onRemove: function (m) {
            m.off('moveend zoomend resize', this._redraw, this);
            if (this._canvas && this._canvas.parentNode) {
                this._canvas.parentNode.removeChild(this._canvas);
            }
            this._canvas = null;
            this._map = null;
        },
        setPoints: function (points) {
            this._points = points || [];
            this._redraw();
        },
        setVisible: function (flag) {
            this._visible = Boolean(flag);
            if (this._canvas) {
                this._canvas.style.display = this._visible ? 'block' : 'none';
            }
            if (this._visible) this._redraw();
        },
        _redraw: function () {
            if (!this._map || !this._canvas) return;
            const size = this._map.getSize();
            const topLeft = this._map.containerPointToLayerPoint([0, 0]);
            L.DomUtil.setPosition(this._canvas, topLeft);
            this._canvas.width = size.x;
            this._canvas.height = size.y;
            this._canvas.style.display = this._visible ? 'block' : 'none';

            if (!this._visible || !this._points.length || size.x <= 0 || size.y <= 0) return;

            this._shadowCanvas.width = size.x;
            this._shadowCanvas.height = size.y;
            const sctx = this._shadowCanvas.getContext('2d');
            sctx.clearRect(0, 0, size.x, size.y);

            const zoom = this._map.getZoom();
            const radius = Math.max(22, Math.min(54, Math.round(22 + (zoom - 14) * 9)));
            const blurAlpha = 0.42;

            for (let i = 0; i < this._points.length; i++) {
                const pt = this._points[i];
                const cp = this._map.latLngToContainerPoint([pt.lat, pt.lng]);
                if (cp.x < -radius || cp.y < -radius || cp.x > size.x + radius || cp.y > size.y + radius) {
                    continue;
                }
                const grad = sctx.createRadialGradient(cp.x, cp.y, 2, cp.x, cp.y, radius);
                const weight = pt.weight || 1;
                const a = Math.min(0.95, blurAlpha * weight);
                grad.addColorStop(0, 'rgba(0,0,0,' + a + ')');
                grad.addColorStop(0.55, 'rgba(0,0,0,' + (a * 0.45) + ')');
                grad.addColorStop(1, 'rgba(0,0,0,0)');
                sctx.fillStyle = grad;
                sctx.beginPath();
                sctx.arc(cp.x, cp.y, radius, 0, Math.PI * 2);
                sctx.fill();
            }

            const img = sctx.getImageData(0, 0, size.x, size.y);
            const data = img.data;
            for (let i = 0; i < data.length; i += 4) {
                const alpha = data[i + 3];
                if (alpha > 0) {
                    const offset = alpha * 4;
                    data[i] = HEAT_LUT[offset];
                    data[i + 1] = HEAT_LUT[offset + 1];
                    data[i + 2] = HEAT_LUT[offset + 2];
                    data[i + 3] = Math.min(225, HEAT_LUT[offset + 3]);
                }
            }
            const ctx = this._canvas.getContext('2d');
            ctx.putImageData(img, 0, 0);
        }
    });

    /* ---------------- 3. 自定义 HTML5 Canvas 涟漪动画图层（A7 时间轴新增工单脉冲） ---------------- */

    const CanvasPulseLayer = L.Layer.extend({
        initialize: function () {
            this._points = [];
            this._canvas = null;
            this._rafId = null;
            this._startTime = 0;
        },
        onAdd: function (m) {
            this._map = m;
            this._canvas = L.DomUtil.create('canvas', 'leaflet-pulse-canvas leaflet-zoom-animated');
            this._canvas.style.position = 'absolute';
            this._canvas.style.top = '0';
            this._canvas.style.left = '0';
            this._canvas.style.zIndex = '460';
            m.getPanes().overlayPane.appendChild(this._canvas);
            m.on('moveend zoomend resize', this._syncBounds, this);
            this._syncBounds();
        },
        onRemove: function (m) {
            this._stopLoop();
            m.off('moveend zoomend resize', this._syncBounds, this);
            if (this._canvas && this._canvas.parentNode) {
                this._canvas.parentNode.removeChild(this._canvas);
            }
            this._canvas = null;
            this._map = null;
        },
        setPulsePoints: function (points) {
            this._points = points || [];
            if (this._points.length > 0) {
                this._startTime = performance.now();
                this._startLoop();
            } else {
                this._stopLoop();
                this._clear();
            }
        },
        _syncBounds: function () {
            if (!this._map || !this._canvas) return;
            const size = this._map.getSize();
            const topLeft = this._map.containerPointToLayerPoint([0, 0]);
            L.DomUtil.setPosition(this._canvas, topLeft);
            this._canvas.width = size.x;
            this._canvas.height = size.y;
        },
        _clear: function () {
            if (!this._canvas) return;
            const ctx = this._canvas.getContext('2d');
            ctx.clearRect(0, 0, this._canvas.width, this._canvas.height);
        },
        _startLoop: function () {
            if (this._rafId !== null) return;
            const tick = (now) => {
                this._drawFrame(now);
                this._rafId = window.requestAnimationFrame(tick);
            };
            this._rafId = window.requestAnimationFrame(tick);
        },
        _stopLoop: function () {
            if (this._rafId !== null) {
                window.cancelAnimationFrame(this._rafId);
                this._rafId = null;
            }
        },
        _drawFrame: function (now) {
            if (!this._map || !this._canvas) return;
            this._syncBounds();
            const ctx = this._canvas.getContext('2d');
            const w = this._canvas.width, h = this._canvas.height;
            ctx.clearRect(0, 0, w, h);

            if (!this._points.length || document.hidden) return;

            const elapsed = now - this._startTime;
            const period = 1600;
            for (let i = 0; i < this._points.length; i++) {
                const pt = this._points[i];
                const cp = this._map.latLngToContainerPoint([pt.lat, pt.lng]);
                if (cp.x < -40 || cp.y < -40 || cp.x > w + 40 || cp.y > h + 40) continue;

                const phase = ((elapsed + (i * 190)) % period) / period;
                const radius = 5 + phase * 26;
                const alpha = (1 - phase) * 0.85;

                ctx.beginPath();
                ctx.arc(cp.x, cp.y, radius, 0, Math.PI * 2);
                ctx.strokeStyle = 'rgba(234, 88, 12, ' + alpha.toFixed(3) + ')';
                ctx.lineWidth = 2.4;
                ctx.stroke();

                ctx.beginPath();
                ctx.arc(cp.x, cp.y, 4.5, 0, Math.PI * 2);
                ctx.fillStyle = '#ea580c';
                ctx.fill();
                ctx.lineWidth = 1.4;
                ctx.strokeStyle = '#ffffff';
                ctx.stroke();
            }
        }
    });

    /* ---------------- 4. 地图与基础图层初始化 ---------------- */

    function initMap() {
        map = L.map('analysis-map', {
            center: [22.5356, 113.9325],
            zoom: 16,
            minZoom: 14,
            maxZoom: 19,
            zoomControl: true
        });

        // 严守 WGS84 零偏移底图约束：默认纯校园矢量（离线秒开），可按需切换 OSM（绝不使用 GCJ-02 或 CartoDB）
        osmTileLayer = L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png', {
            maxZoom: 19,
            attribution: '&copy; OpenStreetMap contributors'
        });

        map.createPane('vectorBasemapPane');
        map.getPane('vectorBasemapPane').style.zIndex = '250';
        map.getPane('vectorBasemapPane').style.pointerEvents = 'none';

        vectorBackdropGroup = L.layerGroup().addTo(map);
        issueDotsLayer = L.layerGroup().addTo(map);
        heatmapLayer = new CanvasHeatmapLayer().addTo(map);
        pulseLayer = new CanvasPulseLayer().addTo(map);
    }

    function applyBasemapMode(mode) {
        state.basemap = mode;
        if (mode === 'osm') {
            if (!map.hasLayer(osmTileLayer)) map.addLayer(osmTileLayer);
            if (map.hasLayer(vectorBackdropGroup)) map.removeLayer(vectorBackdropGroup);
        } else {
            if (map.hasLayer(osmTileLayer)) map.removeLayer(osmTileLayer);
            if (!map.hasLayer(vectorBackdropGroup)) map.addLayer(vectorBackdropGroup);
        }
    }

    async function loadGeoJSON(url) {
        const res = await fetch(url);
        if (!res.ok) throw new Error('加载失败: ' + url);
        return res.json();
    }

    async function loadVectorLayers() {
        const [detail, zones, buildings, greens, waters, roads] = await Promise.all([
            loadGeoJSON('data/detail_area.geojson'),
            loadGeoJSON('data/zone_units.geojson'),
            loadGeoJSON('data/building_area.geojson'),
            loadGeoJSON('data/green_area.geojson'),
            loadGeoJSON('data/water_area.geojson'),
            loadGeoJSON('data/road_area.geojson')
        ]);

        state.detailData = detail;
        state.zonesData = zones;

        // 统计碎斑信息（A1 规范要求透明说明）
        let sliverArea = 0;
        let sliverCount = 0;
        zones.features.forEach(f => {
            if (f.properties && f.properties.status === 'review') {
                sliverCount += 1;
                sliverArea += Number(f.properties.area_m2 || 0);
            }
        });
        state.reviewSliverCount = sliverCount;
        state.reviewSliverArea = sliverArea;

        // 纯校园矢量背景（切换至「纯校园矢量」时呈现，置于专题图下方）
        L.geoJSON(detail, {
            pane: 'vectorBasemapPane',
            interactive: false,
            style: { color: '#64748b', weight: 1.5, fillColor: '#f8fafc', fillOpacity: 1 }
        }).addTo(vectorBackdropGroup);
        L.geoJSON(greens, {
            pane: 'vectorBasemapPane',
            interactive: false,
            style: { stroke: false, fillColor: '#d7ebd2', fillOpacity: 0.9 }
        }).addTo(vectorBackdropGroup);
        L.geoJSON(waters, {
            pane: 'vectorBasemapPane',
            interactive: false,
            style: { stroke: false, fillColor: '#bae6fd', fillOpacity: 0.9 }
        }).addTo(vectorBackdropGroup);
        L.geoJSON(roads, {
            pane: 'vectorBasemapPane',
            interactive: false,
            style: { color: '#cbd5e1', weight: 0.6, fillColor: '#e2e8f0', fillOpacity: 0.9 }
        }).addTo(vectorBackdropGroup);

        // 校园边界外轮廓（两种底图都保留极细轮廓）
        L.geoJSON(detail, {
            interactive: false,
            style: { color: '#334155', weight: 1.4, dashArray: '5,4', fill: false }
        }).addTo(map);

        // 建筑轮廓浅描边（辅助空间辨识，不抢专题图色彩）
        L.geoJSON(buildings, {
            interactive: false,
            style: { color: '#64748b', weight: 0.45, opacity: 0.45, fillColor: '#ffffff', fillOpacity: 0.14 }
        }).addTo(map);

        // 功能分区专题图图层
        zoneLayer = L.geoJSON(zones, {
            style: () => ({ color: '#475569', weight: 1, fillOpacity: 0.35 }),
            onEachFeature: function (feature, layer) {
                const uid = feature.properties.unit_id;
                zoneLayerMap.set(uid, layer);
                layer.on('click', function () {
                    if (feature.properties.status === 'review') return;
                    toggleSelectZone(uid, false);
                });
                layer.bindTooltip('', { sticky: true, direction: 'top', className: 'zone-tooltip' });
            }
        }).addTo(map);

        const bounds = zoneLayer.getBounds();
        if (bounds.isValid()) {
            map.fitBounds(bounds.pad(0.06));
        }
    }

    /* ---------------- 5. 实时工单数据获取 ---------------- */

    async function fetchBackendIssues() {
        const controller = new AbortController();
        const timer = setTimeout(() => controller.abort(), 5000);
        try {
            const url = (typeof API === 'string' ? API : 'http://127.0.0.1:8000') + '/api/issues';
            const res = await fetch(url, { signal: controller.signal });
            if (res.status === 401) {
                const error = new Error('请先登录后查看当前账号工单');
                error.code = 'UNAUTHORIZED';
                throw error;
            }
            if (!res.ok) throw new Error('HTTP ' + res.status);
            return await res.json();
        } finally {
            clearTimeout(timer);
        }
    }

    async function loadLiveIssues() {
        const issues = await fetchBackendIssues();
        if (!Array.isArray(issues)) throw new Error('后端工单格式错误');
        state.allRawIssues = issues;
        const badge = document.getElementById('data-source-badge');
        if (badge) badge.hidden = true;
        indexIssuesSpatially();
        refreshAll();
        dataChangedCallbacks.forEach(cb => cb(state.availableMonths.slice()));
    }

    // 预计算每条工单所属的校园内外、unit_id 与月份
    function indexIssuesSpatially() {
        const indexed = [];
        let outside = 0;
        const monthSet = new Set();

        const zoneFeats = state.zonesData.features;
        const detailFeats = state.detailData.features;

        for (let i = 0; i < state.allRawIssues.length; i++) {
            const item = state.allRawIssues[i];
            const lat = Number(item.lat ?? item.latitude);
            const lng = Number(item.lng ?? item.longitude);
            if (!Number.isFinite(lat) || !Number.isFinite(lng)) continue;

            const pt = [lng, lat];
            const inCampus = detailFeats.some(f => pointInGeometry(pt, f.geometry));
            if (!inCampus) {
                outside += 1;
                continue;
            }

            let unitId = 'U0';
            let unitStatus = 'unassigned';
            const matches = zoneFeats.filter(zf => pointInGeometry(pt, zf.geometry));
            if (matches.length > 1 || matches.some(zf => zf.properties.status === 'review')) {
                unitId = 'REVIEW';
                unitStatus = 'review';
            } else if (matches.length === 1) {
                unitId = matches[0].properties.unit_id;
                unitStatus = matches[0].properties.status;
            }

            const rawDate = String(item.created_at || item.createdAt || '');
            const month = CampusUtils.monthOf(rawDate);
            if (!month) continue;
            monthSet.add(month);

            indexed.push(Object.assign({}, item, {
                lat: lat,
                lng: lng,
                _unitId: unitId,
                _unitStatus: unitStatus,
                _month: month,
                _category: getIssueServiceKey(item)
            }));
        }

        state.indexedIssues = indexed;
        state.outsideCount = outside;
        state.availableMonths = Array.from(monthSet).sort();
        // 保留中间没有工单的月份，时间轴可回放空月份。
        if (state.availableMonths.length > 1) {
            const first = state.availableMonths[0].split('-').map(Number);
            const last = state.availableMonths[state.availableMonths.length - 1];
            const continuous = [];
            let year = first[0], month = first[1];
            while (`${year}-${String(month).padStart(2, '0')}` <= last) {
                continuous.push(`${year}-${String(month).padStart(2, '0')}`);
                if (month === 12) { year++; month = 1; } else month++;
            }
            state.availableMonths = continuous;
        }
    }

    /* ---------------- 6. 筛选与聚合计算 ---------------- */

    function matchesAttrFilters(issue) {
        if (state.category && issue._category !== state.category) return false;
        if (state.status === 'open') {
            if (issue.status === 'resolved') return false;
        } else if (state.status && issue.status !== state.status) {
            return false;
        }
        return true;
    }

    function matchesTimeFilter(issue) {
        if (!state.activeMonth) return true;
        if (state.timeMode === 'monthly') return issue._month === state.activeMonth;
        return issue._month <= state.activeMonth;
    }

    function aggregateZones(issues) {
        const mapByUnit = new Map();
        mapByUnit.set('REVIEW', {unit_id:'REVIEW',name:'归属待核',fullName:'多区命中或待核单元',
            status:'review',area_m2:0,area_ha:0,count:0,openCount:0,pendingCount:0,
            processingCount:0,resolvedCount:0,density:0});
        state.zonesData.features.forEach(f => {
            const p = f.properties;
            const meta = getZoneMeta(p.unit_id, p);
            mapByUnit.set(p.unit_id, {
                unit_id: p.unit_id,
                name: meta.short,
                fullName: meta.full,
                status: p.status,
                area_m2: Number(p.area_m2 || 0),
                area_ha: Number(p.area_m2 || 0) / 10000,
                count: 0,
                openCount: 0,
                pendingCount: 0,
                processingCount: 0,
                resolvedCount: 0,
                density: 0
            });
        });

        issues.forEach(it => {
            const rec = mapByUnit.get(it._unitId);
            if (!rec) return;
            rec.count += 1;
            if (it.status === 'unassigned') {
                rec.openCount += 1;
            } else if (it.status === 'pending') {
                rec.pendingCount += 1;
                rec.openCount += 1;
            } else if (it.status === 'processing') {
                rec.processingCount += 1;
                rec.openCount += 1;
            } else if (it.status === 'resolved') {
                rec.resolvedCount += 1;
            }
        });

        mapByUnit.forEach(rec => {
            rec.density = rec.area_m2 > 0 ? (rec.count * 10000 / rec.area_m2) : 0;
        });

        return mapByUnit;
    }

    function pickClassBreaks(values, rampLength) {
        const pos = values.filter(v => v > 0);
        const max = pos.length ? Math.max(...pos) : 1;
        const step = max / rampLength;
        return { max: max, step: step };
    }

    function getColorForValue(val, breaks, ramp) {
        if (val <= 0) return '#f1f5f9';
        const idx = Math.min(ramp.length - 1, Math.floor((val - 1e-9) / breaks.step));
        return ramp[Math.max(0, idx)];
    }

    /* ---------------- 7. 渲染地图、图例、KPI、ECharts 与明细表 ---------------- */

    function refreshAll() {
        if (!state.zonesData) return;

        // 全时间范围但应用了类别/状态筛选（供月度趋势图使用）
        const attrFilteredAllMonths = state.indexedIssues.filter(matchesAttrFilters);
        // 当前时间窗口 + 类别/状态筛选（供专题图、热力图、排行图、表格使用）
        const currentIssues = attrFilteredAllMonths.filter(matchesTimeFilter);
        // 如果聚焦了某分区，则类别饼图/趋势图/KPI联动到该分区
        const scopedCurrent = state.selectedUnitId
            ? currentIssues.filter(it => it._unitId === state.selectedUnitId)
            : currentIssues;
        const scopedAllMonths = state.selectedUnitId
            ? attrFilteredAllMonths.filter(it => it._unitId === state.selectedUnitId)
            : attrFilteredAllMonths;

        const zoneStats = aggregateZones(currentIssues);
        const activeRows = Array.from(zoneStats.values())
            .filter(r => r.status === 'assigned' || r.status === 'unassigned');

        updateMapLayers(zoneStats, activeRows, currentIssues);
        updateLegend(activeRows);
        updateFocusPill(zoneStats);
        updateKPIs(scopedCurrent, activeRows);
        updateRankChart(activeRows);
        updateCategoryChart(scopedCurrent);
        updateMonthlyChart(scopedAllMonths);
        updateZoneTable(activeRows, Array.from(zoneStats.values()).filter(r=>r.status==='review').reduce((total,r)=>total+r.count,0));
        updateTimelineHint(currentIssues.length);
        window.dispatchEvent(new CustomEvent('campus-analysis-refresh', {detail:{
            category:state.category,status:state.status,
            activeMonth:state.activeMonth,timeMode:state.timeMode,count:currentIssues.length,
            units:Object.fromEntries(Array.from(zoneStats.values()).map(r=>[r.unit_id,r.count]))
        }}));
    }

    function updateMapLayers(zoneStats, activeRows, currentIssues) {
        const isDensity = state.mode === 'density';
        const isHeat = state.mode === 'heatmap';
        const values = activeRows.map(r => isDensity ? r.density : r.count);
        const ramp = isDensity ? DENSITY_RAMP : COUNT_RAMP;
        const breaks = pickClassBreaks(values, ramp.length);

        zoneLayer.eachLayer(function (layer) {
            const p = layer.feature.properties;
            const st = zoneStats.get(p.unit_id);
            const isSelected = state.selectedUnitId === p.unit_id;

            if (p.status === 'review') {
                layer.setStyle({
                    color: '#94a3b8', weight: 0.6, fillColor: '#cbd5e1', fillOpacity: 0.25
                });
                layer.setTooltipContent(
                    '<strong>归属待核区域（' + escapeHtml(p.unit_id) + '）</strong><br>面积：' +
                    Number(p.area_m2 || 0).toFixed(2) + ' m²<br>不纳入正式分区排名'
                );
                return;
            }

            let fillColor = '#e2e8f0';
            let fillOpacity = 0.2;

            if (isHeat) {
                fillColor = isSelected ? '#fef3c7' : '#cbd5e1';
                fillOpacity = isSelected ? 0.16 : 0.06;
            } else {
                const v = isDensity ? st.density : st.count;
                fillColor = getColorForValue(v, breaks, ramp);
                fillOpacity = v > 0 ? 0.62 : 0.28;
            }

            layer.setStyle({
                color: isSelected ? '#b45309' : '#334155',
                weight: isSelected ? 3.5 : 1.3,
                dashArray: null,
                fillColor: fillColor,
                fillOpacity: fillOpacity
            });

            if (isSelected && layer.bringToFront) {
                layer.bringToFront();
            }

            layer.setTooltipContent(
                '<strong>' + escapeHtml(st.fullName) + '</strong><br>' +
                '编号：' + escapeHtml(st.unit_id) + ' · 面积：' + st.area_ha.toFixed(2) + ' ha<br>' +
                '工单数：<b>' + st.count + '</b> 件（未解决 ' + st.openCount + ' 件）<br>' +
                '故障密度：<b>' + st.density.toFixed(2) + '</b> 件/公顷<br>' +
                '<span style="color:#64748b">点击' + (isSelected ? '取消聚焦' : '聚焦并联动图表') + '</span>'
            );
        });

        // HTML5 Canvas 热力图
        if (isHeat) {
            heatmapLayer.setPoints(currentIssues.map(it => ({
                lat: it.lat,
                lng: it.lng,
                weight: 1
            })));
            heatmapLayer.setVisible(true);
        } else {
            heatmapLayer.setVisible(false);
        }

        // 工单点位层（热力图模式下仅展示被选中分区的点位或隐藏，保持画面清爽）
        issueDotsLayer.clearLayers();
        const dotsToShow = isHeat
            ? (state.selectedUnitId ? currentIssues.filter(it => it._unitId === state.selectedUnitId) : [])
            : currentIssues;

        dotsToShow.forEach(it => {
            const isDim = state.selectedUnitId && it._unitId !== state.selectedUnitId;
            const color = STATUS_COLORS[it.status] || '#475569';
            const marker = L.circleMarker([it.lat, it.lng], {
                radius: isDim ? 3 : 4.5,
                color: '#ffffff',
                weight: 1,
                fillColor: color,
                fillOpacity: isDim ? 0.28 : 0.88
            });
            const meta = getZoneMeta(it._unitId);
            marker.bindPopup(
                '<strong>' + escapeHtml(it.title || '设施故障工单') + '</strong><br>' +
                '分区：' + escapeHtml(meta.short) + ' (' + escapeHtml(it._unitId) + ')<br>' +
                '类别：' + escapeHtml(getCategoryName(it._category)) + ' · 状态：' + escapeHtml(getStatusName(it.status)) + '<br>' +
                '位置：' + escapeHtml(it.location_desc || '—') + '<br>' +
                '时间：' + escapeHtml(String(it.created_at || '').slice(0, 10))
            );
            marker.addTo(issueDotsLayer);
        });

        // A7 时间轴新增点位脉冲动画
        if (state.activeMonth) {
            const newPoints = currentIssues.filter(it => it._month === state.activeMonth);
            pulseLayer.setPulsePoints(newPoints);
        } else {
            pulseLayer.setPulsePoints([]);
        }
    }

    function updateLegend(activeRows) {
        const el = document.getElementById('map-legend');
        if (!el) return;

        if (state.mode === 'heatmap') {
            el.innerHTML =
                '<div class="legend-title">故障热力密度</div>' +
                '<div class="legend-gradient"></div>' +
                '<div class="legend-scale-labels"><span>低频</span><span>中频</span><span>高频热点</span></div>' +
                '<div class="legend-foot">Canvas 实时渲染 · 随缩放自适应半径</div>';
            return;
        }

        const isDensity = state.mode === 'density';
        const ramp = isDensity ? DENSITY_RAMP : COUNT_RAMP;
        const vals = activeRows.map(r => isDensity ? r.density : r.count);
        const breaks = pickClassBreaks(vals, ramp.length);
        const unit = isDensity ? '件/ha' : '件';

        let html = '<div class="legend-title">' + (isDensity ? '故障密度分级 (件/公顷)' : '工单数量分级 (件)') + '</div>';
        if (!isDensity && breaks.max <= 5) {
            const maxInt = Math.max(1, Math.round(breaks.max));
            html += '<div class="legend-row"><span class="legend-swatch" style="background:#f1f5f9"></span><span>0 件</span></div>';
            for (let v = 1; v <= maxInt; v++) {
                const c = getColorForValue(v, breaks, ramp);
                html += '<div class="legend-row"><span class="legend-swatch" style="background:' + c + '"></span><span>' + v + ' ' + unit + '</span></div>';
            }
        } else {
            for (let i = 0; i < ramp.length; i++) {
                const lo = i * breaks.step;
                const hi = (i + 1) * breaks.step;
                const label = isDensity
                    ? lo.toFixed(2) + ' – ' + hi.toFixed(2) + ' ' + unit
                    : (i === 0 ? 1 : Math.floor(lo) + 1) + ' – ' + Math.max(1, Math.round(hi)) + ' ' + unit;
                html += '<div class="legend-row"><span class="legend-swatch" style="background:' + ramp[i] + '"></span><span>' + label + '</span></div>';
            }
        }
        html += '<div class="legend-foot">点击地图分区联动右侧图表</div>';
        el.innerHTML = html;
    }

    function updateFocusPill(zoneStats) {
        const pill = document.getElementById('zone-focus-pill');
        const txt = document.getElementById('zone-focus-text');
        if (!pill || !txt) return;
        if (!state.selectedUnitId) {
            pill.hidden = true;
            return;
        }
        const st = zoneStats.get(state.selectedUnitId);
        txt.textContent = '聚焦：' + (st ? st.fullName : state.selectedUnitId);
        pill.hidden = false;
    }

    function updateKPIs(scopedIssues, activeRows) {
        const total = scopedIssues.length;
        const open = scopedIssues.filter(it => it.status !== 'resolved').length;

        document.getElementById('kpi-total').textContent = total + ' 件';

        document.getElementById('kpi-open').textContent = open + ' 件';

        // 重点巡检分区包含公共服务区，待核碎斑不计入比较。
        const ranked = activeRows.slice();
        const isDensity = state.mode === 'density';
        ranked.sort((a, b) => (isDensity ? b.density - a.density : b.count - a.count));
        const top = ranked[0];
        if (top && (isDensity ? top.density > 0 : top.count > 0)) {
            document.getElementById('kpi-hotspot').textContent = top.name;
        } else {
            document.getElementById('kpi-hotspot').textContent = '暂无';
        }
    }

    function ensureChart(id, current) {
        if (!window.echarts) return null;
        if (current) return current;
        const dom = document.getElementById(id);
        if (!dom) return null;
        const chart = echarts.init(dom, null, { renderer: 'svg' });
        window.addEventListener('resize', () => chart.resize());
        return chart;
    }

    function updateRankChart(activeRows) {
        rankChart = ensureChart('chart-zone-rank', rankChart);
        if (!rankChart) return;

        const isDensity = state.mode === 'density';
        document.getElementById('rank-chart-title').textContent = isDensity
            ? '分区故障密度排行 (件/公顷)'
            : '分区工单数量排行 (件)';

        const rows = activeRows.slice().sort((a, b) => isDensity ? a.density - b.density : a.count - b.count);
        const labels = rows.map(r => r.name);
        const data = rows.map(r => {
            const val = isDensity ? Number(r.density.toFixed(2)) : r.count;
            const isSel = state.selectedUnitId === r.unit_id;
            let color = isDensity ? '#ea580c' : '#1d6fa5';
            if (isSel) color = '#f59e0b';
            else if (state.selectedUnitId) color = '#cbd5e1';
            return {
                value: val,
                unitId: r.unit_id,
                count: r.count,
                density: r.density,
                itemStyle: { color: color, borderRadius: [0, 3, 3, 0] }
            };
        });

        rankChart.setOption({
            tooltip: {
                trigger: 'axis',
                axisPointer: { type: 'shadow' },
                formatter: function (params) {
                    const p = params[0];
                    if (!p) return '';
                    const d = p.data;
                    return '<b>' + escapeHtml(p.name) + '</b> (' + d.unitId + ')<br>' +
                        '工单：' + d.count + ' 件<br>' +
                        '密度：' + d.density.toFixed(2) + ' 件/公顷';
                }
            },
            grid: { left: 108, right: 44, top: 8, bottom: 20 },
            xAxis: { type: 'value', axisLabel: { fontSize: 11, color: '#5f7484' }, splitLine: { lineStyle: { color: '#edf2f6' } } },
            yAxis: { type: 'category', data: labels, axisLabel: { fontSize: 11, color: '#334e62' } },
            series: [{
                type: 'bar',
                data: data,
                barMaxWidth: 16,
                label: { show: true, position: 'right', fontSize: 11, color: '#334e62' }
            }]
        }, true);

        rankChart.off('click');
        rankChart.on('click', function (params) {
            if (params && params.data && params.data.unitId) {
                toggleSelectZone(params.data.unitId, true);
            }
        });
    }

    function updateCategoryChart(scopedIssues) {
        categoryChart = ensureChart('chart-category', categoryChart);
        if (!categoryChart) return;

        const scopeEl = document.getElementById('category-chart-scope');
        if (scopeEl) {
            scopeEl.textContent = state.selectedUnitId ? (getZoneMeta(state.selectedUnitId).short) : '全校口径';
        }

        const counts = {};
        SERVICE_CATEGORY_KEYS.forEach(key => { counts[key] = 0; });
        scopedIssues.forEach(it => { counts[it._category] = (counts[it._category] || 0) + 1; });
        const items = SERVICE_CATEGORY_KEYS
            .map(key => ({ name: getCategoryName(key), value: counts[key], itemStyle: { color: CAT_COLORS[key] } }))
            .filter(x => x.value > 0);

        categoryChart.setOption({
            title: {
                show: items.length === 0,
                text: '当前无匹配工单',
                left: 'center', top: 'middle',
                textStyle: { fontSize: 13, color: '#7a8f9f' }
            },
            tooltip: { trigger: 'item', formatter: '{b}：{c} 件（{d}%）' },
            legend: {
                show: items.length > 0,
                orient: 'vertical', right: 8, top: 'middle',
                icon: 'circle', itemWidth: 9, itemHeight: 9,
                textStyle: { fontSize: 12, color: '#3b5365' }
            },
            series: [{
                type: 'pie',
                radius: ['42%', '72%'],
                center: ['33%', '50%'],
                label: { show: false },
                data: items
            }]
        }, true);
    }

    function updateMonthlyChart(scopedAllMonths) {
        monthlyChart = ensureChart('chart-monthly', monthlyChart);
        if (!monthlyChart) return;

        const months = state.availableMonths;
        const monthlyCounts = months.map(() => 0);
        const cumulativeCounts = [];
        const idxMap = new Map(months.map((m, i) => [m, i]));

        scopedAllMonths.forEach(it => {
            const idx = idxMap.get(it._month);
            if (idx !== undefined) monthlyCounts[idx] += 1;
        });

        let running = 0;
        for (let i = 0; i < monthlyCounts.length; i++) {
            running += monthlyCounts[i];
            cumulativeCounts.push(running);
        }

        const barData = months.map((m, i) => {
            const isActive = state.activeMonth === m;
            return {
                value: monthlyCounts[i],
                month: m,
                itemStyle: {
                    color: isActive ? '#ea580c' : (state.activeMonth && m <= state.activeMonth && state.timeMode === 'cumulative' ? '#3b82f6' : '#93c5fd'),
                    borderRadius: [3, 3, 0, 0]
                }
            };
        });

        monthlyChart.setOption({
            tooltip: { trigger: 'axis' },
            legend: { left: 'center', top: 0, itemWidth: 10, itemHeight: 8, textStyle: { fontSize: 11, color: '#556c7d' } },
            grid: { left: 32, right: 34, top: 38, bottom: 24 },
            xAxis: {
                type: 'category',
                data: months.map(m => m.slice(2)),
                axisLabel: { fontSize: 11, color: '#4c6475' }
            },
            yAxis: [
                { type: 'value', name: '新增', nameGap: 10, minInterval: 1, nameTextStyle: { fontSize: 10, color: '#6b8090' }, axisLabel: { fontSize: 10, color: '#6b8090' }, splitLine: { lineStyle: { color: '#edf2f6' } } },
                { type: 'value', name: '累计', nameGap: 10, minInterval: 1, nameTextStyle: { fontSize: 10, color: '#6b8090' }, axisLabel: { fontSize: 10, color: '#6b8090' }, splitLine: { show: false } }
            ],
            series: [
                { name: '当期新增', type: 'bar', data: barData, barMaxWidth: 22 },
                { name: '累计工单', type: 'line', yAxisIndex: 1, data: cumulativeCounts, smooth: true, symbolSize: 5, lineStyle: { color: '#1e40af', width: 2 }, itemStyle: { color: '#1e40af' } }
            ]
        }, true);

        monthlyChart.off('click');
        monthlyChart.on('click', function (params) {
            if (params && typeof params.dataIndex === 'number' && window.SZUTimeline) {
                const m = months[params.dataIndex];
                if (m) window.SZUTimeline.jumpToMonth(m);
            }
        });
    }

    function updateZoneTable(activeRows, reviewCount = 0) {
        const tbody = document.getElementById('zone-stats-tbody');
        if (!tbody) return;
        const isDensity = state.mode === 'density';
        const sorted = activeRows.slice().sort((a, b) => {
            return isDensity ? b.density - a.density : b.count - a.count;
        });

        tbody.innerHTML = sorted.map(r => {
            const cls = [];
            if (state.selectedUnitId === r.unit_id) cls.push('is-selected');
            return '<tr data-unit-id="' + escapeHtml(r.unit_id) + '" class="' + cls.join(' ') + '">' +
                '<td>' + escapeHtml(r.name) + '</td>' +
                '<td>' + r.area_ha.toFixed(2) + '</td>' +
                '<td>' + r.count + '</td>' +
                '<td>' + r.openCount + '</td>' +
                '<td>' + r.density.toFixed(2) + '</td>' +
                '</tr>';
        }).join('');

        tbody.querySelectorAll('tr').forEach(tr => {
            tr.addEventListener('click', () => {
                toggleSelectZone(tr.dataset.unitId, true);
            });
        });

        const sliverNote = document.getElementById('review-sliver-note');
        if (sliverNote) {
            sliverNote.textContent = '另有 ' + state.reviewSliverCount + ' 块边界归属待核的小区域（合计 ' +
                state.reviewSliverArea.toFixed(2) + ' m²），相关待核工单 ' + reviewCount + ' 条单独计数，不混入分区排名。';
        }
    }

    function updateTimelineHint(count) {
        const hint = document.getElementById('tl-count-hint');
        if (!hint) return;
        if (!state.activeMonth) {
            hint.textContent = '共 ' + count + ' 件（全时段）';
        } else {
            hint.textContent = (state.timeMode === 'cumulative' ? '累计 ' : '新增 ') + count + ' 件';
        }
    }

    /* ---------------- 8. 交互绑定 ---------------- */

    function toggleSelectZone(unitId, shouldZoom) {
        if (state.selectedUnitId === unitId) {
            state.selectedUnitId = null;
        } else {
            state.selectedUnitId = unitId;
            if (shouldZoom && zoneLayerMap.has(unitId)) {
                const layer = zoneLayerMap.get(unitId);
                if (layer.getBounds) {
                    map.fitBounds(layer.getBounds().pad(0.25), { maxZoom: 17 });
                }
            }
        }
        refreshAll();
    }

    function clearSelectedZone() {
        state.selectedUnitId = null;
        if (zoneLayer && zoneLayer.getBounds().isValid()) {
            map.fitBounds(zoneLayer.getBounds().pad(0.06));
        }
        refreshAll();
    }

    function bindEvents() {
        document.querySelectorAll('#mode-group .mode-btn').forEach(btn => {
            btn.addEventListener('click', function () {
                document.querySelectorAll('#mode-group .mode-btn').forEach(b => b.classList.remove('is-active'));
                btn.classList.add('is-active');
                state.mode = btn.dataset.mode;
                refreshAll();
            });
        });

        document.getElementById('filter-category').addEventListener('change', e => {
            state.category = e.target.value;
            refreshAll();
        });

        document.getElementById('filter-status').addEventListener('change', e => {
            state.status = e.target.value;
            refreshAll();
        });

        document.getElementById('basemap-select').addEventListener('change', e => {
            applyBasemapMode(e.target.value);
        });

        document.getElementById('zone-focus-clear').addEventListener('click', clearSelectedZone);
    }

    /* ---------------- 9. 对外模块接口（供 timeline.js 协同） ---------------- */

    window.SZUAnalysis = {
        setTimeFilter: function (month, mode) {
            state.activeMonth = month || null;
            if (mode === 'cumulative' || mode === 'monthly') {
                state.timeMode = mode;
            }
            refreshAll();
        },
        getAvailableMonths: function () {
            return state.availableMonths.slice();
        },
        onReady: function (cb) {
            if (isReady) cb(state.availableMonths.slice());
            else readyCallbacks.push(cb);
        },
        onDataChanged: function (cb) {
            dataChangedCallbacks.push(cb);
        }
    };

    /* ---------------- 10. 启动入口 ---------------- */

    async function boot() {
        const access = document.getElementById('analysis-access-status');
        if (!window.campusAccount || !isCampusAdmin()) {
            location.replace('dashboard.html');
            return;
        }
        try {
            const response = await fetch(API + '/api/auth/me', {cache:'no-store'});
            if (response.status === 401 || response.status === 403) {
                location.replace('dashboard.html');
                return;
            }
            if (!response.ok) throw Error('权限验证服务不可用');
            const account = await response.json();
            if (account.role !== 'admin') {
                location.replace('dashboard.html');
                return;
            }
        } catch (error) {
            access.textContent='无法验证管理员权限，请连接后端后刷新。';
            return;
        }
        access.hidden=true;
        document.querySelector('.analysis-toolbar').hidden=false;
        document.querySelector('.analysis-workspace').hidden=false;
        if (window.location.protocol === 'file:') {
            const badge = document.getElementById('data-source-badge');
            if (badge) {
                badge.textContent = '请双击项目根目录的「启动网站.cmd」并通过 http://127.0.0.1:5500/analysis.html 访问';
                badge.className = 'source-badge is-error';
            }
            return;
        }
        initMap();
        bindEvents();
        try {
            await loadVectorLayers();
            applyBasemapMode(state.basemap);
            await loadLiveIssues();
            isReady = true;
            readyCallbacks.forEach(cb => cb(state.availableMonths.slice()));
        } catch (err) {
            if (err.code === 'UNAUTHORIZED') {
                location.replace('dashboard.html');
                return;
            }
            document.querySelector('.analysis-workspace').hidden = true;
            const badge = document.getElementById('data-source-badge');
            if (badge) {
                badge.hidden = false;
                badge.textContent = '实时空间数据加载失败，请检查后端并刷新页面。';
                badge.className = 'source-badge is-error';
            }
            console.error('[SZUAnalysis]', err);
        }
    }

    document.addEventListener('DOMContentLoaded', boot);
})();
