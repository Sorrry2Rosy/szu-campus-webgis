/* ==========================================================
   map-report.js — A4.2 空间位置自动识别 + A4.3 智能报修面板
   课程主线对应：
     - 异步通信（async/await + fetch 超时控制与优雅降级）
     - GeoJSON 矢量解析与客户端几何运算（点落面 + 测地线距离）
     - DOM 事件驱动联动（选点/切类别/紧急熔断实时刷新推荐）
   数据契约严格对齐 docs/WebGIS_报修渠道推荐_后端任务书.md 与 docs/A1空间数据维护说明.md
========================================================== */
(function () {
    'use strict';

    window.SZUMap = window.SZUMap || {};

    // 7 类标准服务分类与兼容粗分类映射
    const SERVICE_CATEGORIES = {
        campus_lighting:    { name: '校园公共照明',   legacy: 'light',    desc: '公共道路路灯；室内灯具归水电维修' },
        campus_road:        { name: '道路及附属设施', legacy: 'road',     desc: '路面、地砖、井盖；排水堵塞归水电维修' },
        public_facility:    { name: '公共服务设施',   legacy: 'facility', desc: '座椅、垃圾桶、体育器材等公共设施' },
        dorm_property:      { name: '宿舍设备与物业', legacy: 'facility', desc: '门锁、家具、空调、热水器等' },
        water_electric:     { name: '水电及排水',     legacy: 'facility', desc: '漏水、跳闸、管道堵塞、室内灯具' },
        campus_network:     { name: '校园网络服务',   legacy: 'facility', desc: '宿舍宽带 / 教学办公校园网' },
        teaching_equipment: { name: '教学多媒体设备', legacy: 'facility', desc: '投影仪、教学电脑、话筒、中控' }
    };

    const _data = {
        detail_area: null,
        zone_units: null,
        building_area: null,
        ann_point: null,
        road_area: null
    };

    let _els = {};
    let _lastLatLng = null;
    let _lastContext = null;
    let _requestSeq = 0;

    function escapeHtml(val) {
        const span = document.createElement('span');
        span.textContent = val === undefined || val === null ? '' : String(val);
        return span.innerHTML;
    }

    /* ---------------- 1. WGS84 几何运算工具 ---------------- */

    function distanceMeters(lat1, lng1, lat2, lng2) {
        const R = 6378137;
        const d2r = Math.PI / 180;
        const dLat = (lat2 - lat1) * d2r;
        const dLng = (lng2 - lng1) * d2r;
        const a = Math.sin(dLat / 2) ** 2 +
            Math.cos(lat1 * d2r) * Math.cos(lat2 * d2r) * Math.sin(dLng / 2) ** 2;
        return 2 * R * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
    }

    // 射线法判断点 [lng, lat] 是否在闭合环内
    function pointInRing(pt, ring) {
        const x = pt[0], y = pt[1];
        let inside = false;
        for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
            const xi = ring[i][0], yi = ring[i][1];
            const xj = ring[j][0], yj = ring[j][1];
            const intersect = ((yi > y) !== (yj > y)) &&
                (x < (xj - xi) * (y - yi) / (yj - yi + 1e-18) + xi);
            if (intersect) inside = !inside;
        }
        return inside;
    }

    // 支持带孔洞 Polygon（coordinates[0] 为外环，其余为内洞）
    function pointInPolygon(pt, coords) {
        if (!coords || !coords.length || !pointInRing(pt, coords[0])) return false;
        for (let i = 1; i < coords.length; i++) {
            if (pointInRing(pt, coords[i])) return false;
        }
        return true;
    }

    function pointInGeometry(pt, geom) {
        if (!geom) return false;
        if (geom.type === 'Polygon') return pointInPolygon(pt, geom.coordinates);
        if (geom.type === 'MultiPolygon') return geom.coordinates.some(p => pointInPolygon(pt, p));
        return false;
    }

    // 点到线段（本地平面近似，米）最短距离
    function pointToSegmentMeters(lat, lng, a, b) {
        const cosLat = Math.cos(lat * Math.PI / 180);
        const mx = 111320 * cosLat;
        const my = 110540;
        const px = 0, py = 0;
        const ax = (a[0] - lng) * mx, ay = (a[1] - lat) * my;
        const bx = (b[0] - lng) * mx, by = (b[1] - lat) * my;
        const dx = bx - ax, dy = by - ay;
        const lenSq = dx * dx + dy * dy;
        let t = lenSq === 0 ? 0 : ((px - ax) * dx + (py - ay) * dy) / lenSq;
        t = Math.max(0, Math.min(1, t));
        const cx = ax + t * dx, cy = ay + t * dy;
        return Math.hypot(cx - px, cy - py);
    }

    function distanceToGeometryMeters(lat, lng, geom) {
        const pt = [lng, lat];
        if (pointInGeometry(pt, geom)) return 0;

        let minD = Infinity;
        function checkRing(ring) {
            for (let i = 0; i < ring.length - 1; i++) {
                const d = pointToSegmentMeters(lat, lng, ring[i], ring[i + 1]);
                if (d < minD) minD = d;
            }
        }
        if (geom.type === 'Polygon') {
            geom.coordinates.forEach(checkRing);
        } else if (geom.type === 'MultiPolygon') {
            geom.coordinates.forEach(poly => poly.forEach(checkRing));
        }
        return minD;
    }

    /* ---------------- 2. 空间位置自动识别 (A4.2) ---------------- */

    function setSpatialData(key, geojson) {
        if (Object.prototype.hasOwnProperty.call(_data, key)) {
            _data[key] = geojson;
        }
    }

    function analyzeLocation(latlng) {
        const lat = latlng.lat !== undefined ? latlng.lat : latlng.latitude;
        const lng = latlng.lng !== undefined ? latlng.lng : latlng.longitude;
        const pt = [lng, lat];

        const ctx = {
            lat,
            lng,
            campusCode: 'outside',
            campusName: '超出校园服务范围',
            inCampus: false,
            zoneStatus: 'outside', // assigned | review | unassigned | outside
            zoneId: null,
            zoneName: '校外区域',
            zoneUnitId: null,
            reviewCandidates: [],
            nearestZoneName: null,
            nearestZoneDist: null,
            nearbyBuilding: null,     // { name, distance, type, inBuilding }
            nearestPlace: null,       // { name, distance }
            onRoad: false
        };

        // 1) 校区边界判定（detail_area.geojson）
        if (_data.detail_area && Array.isArray(_data.detail_area.features)) {
            for (const f of _data.detail_area.features) {
                if (pointInGeometry(pt, f.geometry)) {
                    const nm = String((f.properties && f.properties.Name) || '');
                    ctx.inCampus = true;
                    if (nm.includes('沧海')) {
                        ctx.campusCode = 'canghai';
                        ctx.campusName = '沧海校区（粤海南区）';
                    } else {
                        ctx.campusCode = 'yuehai';
                        ctx.campusName = '粤海校区';
                    }
                    break;
                }
            }
        }

        // 2) 功能分区归属判定（zone_units.geojson — 严格区分所属 vs 邻近 vs 待核）
        if (ctx.inCampus && _data.zone_units && Array.isArray(_data.zone_units.features)) {
            let hit = null;
            let bestDist = Infinity;
            let bestZone = null;

            for (const f of _data.zone_units.features) {
                const p = f.properties || {};
                if (!hit && pointInGeometry(pt, f.geometry)) {
                    hit = p;
                }
                if (p.status === 'assigned') {
                    const d = distanceToGeometryMeters(lat, lng, f.geometry);
                    if (d < bestDist) {
                        bestDist = d;
                        bestZone = p;
                    }
                }
            }

            if (hit) {
                ctx.zoneStatus = hit.status;
                ctx.zoneUnitId = hit.unit_id;
                ctx.zoneId = hit.zone_id;
                ctx.zoneName = hit.name;
                if (hit.status === 'review' && hit.source_ids) {
                    ctx.reviewCandidates = String(hit.source_ids).split('-');
                }
            } else {
                ctx.zoneStatus = 'unassigned';
                ctx.zoneName = '校内未分区';
            }

            if (ctx.zoneStatus === 'unassigned' && bestZone) {
                ctx.nearestZoneName = bestZone.name;
                ctx.nearestZoneDist = Math.round(bestDist * 10) / 10;
            }
        }

        // 3) 最近已命名建筑识别（building_area.geojson）
        if (_data.building_area && Array.isArray(_data.building_area.features)) {
            let bestD = Infinity;
            let bestB = null;
            for (const f of _data.building_area.features) {
                const p = f.properties || {};
                const name = String(p.Name || '').trim();
                if (!name) continue;
                const d = distanceToGeometryMeters(lat, lng, f.geometry);
                if (d < bestD) {
                    bestD = d;
                    bestB = { name, distance: d, type: p.Type, inBuilding: d === 0 };
                }
            }
            if (bestB && bestB.distance <= 80) {
                ctx.nearbyBuilding = {
                    ...bestB,
                    distance: Math.round(bestB.distance * 10) / 10
                };
            }
        }

        // 4) 最近地名标注（ann_point.geojson）
        if (_data.ann_point && Array.isArray(_data.ann_point.features)) {
            let bestD = Infinity;
            let bestP = null;
            for (const f of _data.ann_point.features) {
                const nm = String((f.properties && f.properties.name) || '').trim();
                if (!nm || !f.geometry || f.geometry.type !== 'Point') continue;
                const [plng, plat] = f.geometry.coordinates;
                const d = distanceMeters(lat, lng, plat, plng);
                if (d < bestD) {
                    bestD = d;
                    bestP = { name: nm, distance: Math.round(d * 10) / 10 };
                }
            }
            if (bestP) ctx.nearestPlace = bestP;
        }

        // 5) 道路辅助判定（road_area.geojson）
        if (_data.road_area && Array.isArray(_data.road_area.features)) {
            for (const f of _data.road_area.features) {
                if (pointInGeometry(pt, f.geometry)) {
                    ctx.onRoad = true;
                    break;
                }
            }
        }

        return ctx;
    }

    /* ---------------- 3. 报修渠道推荐（API 优先 + 本地已核实规则兜底） ---------------- */

    function isSouthwestDorm(ctx) {
        if (ctx.zoneUnitId === 'Z10') return true;
        const bName = ctx.nearbyBuilding ? ctx.nearbyBuilding.name : '';
        return ['轩', '阁', '云杉', '云鹏', '云鹤'].some(k => bName.includes(k));
    }

    function isDormZoneOrBuilding(ctx) {
        if (['Z6', 'Z10', 'Z14'].includes(ctx.zoneUnitId)) return true;
        const bName = ctx.nearbyBuilding ? ctx.nearbyBuilding.name : '';
        if (['斋', '春笛', '夏筝', '秋瑟', '冬筑', '轩', '阁'].some(k => bName.includes(k))) return true;
        return Boolean(ctx.nearbyBuilding && ctx.nearbyBuilding.type === 1201 && ctx.nearbyBuilding.inBuilding);
    }

    function buildLocalRecommendation(ctx, serviceCategory, isEmergency) {
        if (!ctx.inCampus) {
            return {
                source: 'local',
                outOfScope: true,
                dept: '超出深大校园服务范围',
                channel: '校外市政设施请联系深圳 12345 或对应街道/管理处',
                reason: '当前选点位于粤海—沧海校区边界红线外，系统不推荐校内维修部门。'
            };
        }

        const bName = ctx.nearbyBuilding ? ctx.nearbyBuilding.name : '';
        const inSports = ctx.zoneUnitId === 'Z13' || ctx.zoneUnitId === 'Z15';
        const isSW = isSouthwestDorm(ctx);
        const isDorm = isDormZoneOrBuilding(ctx);

        // 紧急状态始终置顶 P0 提示（与常规推荐并行返回）
        let emergency = null;
        if (isEmergency) {
            emergency = {
                title: '紧急危险情况 — 请优先直接拨打 24h 电话，勿仅线上排队',
                lines: [
                    '安全保卫部 24h 报警：0755-26537119 / 26534017（短号 6110）',
                    '交通消防科：0755-26536072 · 校医院急诊：0755-26537163',
                    isSW
                        ? '西南片区宿舍紧急水电：0755-26536500（公寓中心 24h）'
                        : '斋区/南区及公共区抢修：0755-26732006（物业 24h）'
                ]
            };
        }

        let rec;
        if (serviceCategory === 'campus_network') {
            if (isDorm) {
                rec = {
                    dept: '电信 / 移动运营商（信息中心督办）',
                    channel: '电信：0755-26913311 · 移动：18476328678（短号 678678）；未解决转报信息中心 0755-26536188',
                    reason: '学生宿舍区宽带由运营商直接维护（需确认您办理的运营商）。'
                };
            } else {
                rec = {
                    dept: '深圳大学信息中心',
                    channel: '深大企微“网络故障报修” / it.szu.edu.cn / 0755-26536188',
                    reason: '教学办公、图书馆及公共区校园网由信息中心直接运维。'
                };
            }
        } else if (serviceCategory === 'teaching_equipment') {
            if (bName.includes('汇文楼') || bName.includes('文科楼')) {
                rec = {
                    dept: '信息中心 · 汇文楼多媒体维护室',
                    channel: '教室管理室 H3-100：0755-26732101（短号 82101） · 设备维护室 H5-401：0755-26732103（短号 82103）',
                    reason: '已识别位于汇文楼片区，课中故障可直拨驻楼维护短号。'
                };
            } else if (bName.includes('致理楼')) {
                rec = {
                    dept: '信息中心 · 致理楼多媒体维护室',
                    channel: '教室管理室 L1-116：0755-86671956（短号 81956） · 设备维护室 L3-510：0755-26733292（短号 83292）',
                    reason: '已识别位于致理楼片区，课中故障可直拨驻楼维护短号。'
                };
            } else {
                rec = {
                    dept: '深圳大学信息中心（公共多媒体）',
                    channel: '总机 0755-26536188（其他楼栋请同时参考讲台张贴分机）',
                    reason: '公共多媒体教室硬件由信息中心统筹维护（教务部仅负责排课调度）。'
                };
            }
        } else if (serviceCategory === 'water_electric' || serviceCategory === 'dorm_property') {
            if (isSW) {
                rec = {
                    dept: '后勤保障部 · 公寓管理中心（西南片区）',
                    channel: '24h 紧急热线 0755-26536500 · 日常走《公区报障》微信小程序 / 宿管值班室',
                    reason: '已识别位于西南片区宿舍，官方热线明确划归公寓中心 26536500。'
                };
            } else if (isDorm) {
                rec = {
                    dept: '招商积余 / 中航物业（斋区、南区宿舍）',
                    channel: '24h 客服热线 0755-26732006 · 日常走《公区报障》微信小程序 / 宿管值班室',
                    reason: '斋区及南区（沧海）宿舍报修归口中航物业 24h 热线（主管：公寓管理中心）。'
                };
            } else {
                rec = {
                    dept: '后勤保障部能源与修缮管理中心 / 招商积余物业',
                    channel: '《公区报障》小程序 · 24h 热线 0755-26732006 · 电控业务 0755-26535006',
                    reason: '公共建筑水电及排水由后勤能源与修缮管理中心及驻校物业负责。'
                };
            }
        } else if (inSports && serviceCategory === 'public_facility') {
            rec = {
                dept: '后勤保障部 · 体育场馆中心',
                channel: '元平附馆等 0755-26732692 · 运动广场/海边场馆 26535248 · 北区游泳馆 26536081 · 兜底 26536116',
                reason: '已识别位于体育运动区，场馆与器材由体育场馆中心管理。'
            };
        } else {
            const labelMap = {
                campus_lighting: '校园红线内道路照明由后勤能源与修缮管理中心及驻校物业负责养护。',
                campus_road: '校园红线内道路、地砖及井盖由后勤能源与修缮管理中心及驻校物业维护。',
                public_facility: '校园公共设施由后勤保障部（校容/能源修缮中心）及招商积余物业维护。'
            };
            rec = {
                dept: '后勤保障部 / 招商积余（中航物业）',
                channel: '微信扫码《公区报障》小程序 · 0755-26732006 · 督办热线 0755-26536116',
                reason: labelMap[serviceCategory] || '由后勤事务服务中心统筹分派。'
            };
        }

        // 若选点处于交叠待核区域，提示用户核对
        let warning = null;
        if (ctx.zoneStatus === 'review') {
            warning = '该点位落在分区交叠待核带（候选分区：' + ctx.reviewCandidates.join(' / ') + '），建议核对具体位置后提交。';
        } else if (ctx.zoneStatus === 'unassigned') {
            warning = '该点位位于校内未分区（U0），未强行归入邻近功能区。';
        }

        return {
            source: 'local',
            outOfScope: false,
            emergency,
            warning,
            ...rec
        };
    }

    async function fetchBackendMatch(ctx, serviceCategory) {
        if (typeof API === 'undefined') return null;
        const campusCode = ctx.inCampus ? ctx.campusCode : 'yuehai';
        const params = new URLSearchParams({
            campus_code: campusCode,
            service_category: serviceCategory,
            lng: ctx.lng.toFixed(6),
            lat: ctx.lat.toFixed(6)
        });
        const ctrl = new AbortController();
        const timer = setTimeout(() => ctrl.abort(), 1600);
        try {
            const res = await fetch(API + '/api/repair-routes/match?' + params, {
                signal: ctrl.signal,
                cache: 'no-store'
            });
            clearTimeout(timer);
            if (!res.ok) return null;
            const data = await res.json();
            if (!data || !data.decision) return null;
            return data;
        } catch {
            clearTimeout(timer);
            return null;
        }
    }

    /* ---------------- 4. UI 渲染 ---------------- */

    function renderSpatialContext(ctx) {
        if (!_els.spatialBox) return;
        if (!ctx) {
            _els.spatialBox.innerHTML = '<div class="text-muted small">请在地图上点击位置以自动识别</div>';
            return;
        }
        if (!ctx.inCampus) {
            _els.spatialBox.innerHTML = `
                <div class="outside-campus-alert">
                    <strong>⚠ 超出校园服务范围</strong><br>
                    当前选点不在深圳大学粤海 / 沧海校区边界内，请重新在校园内选点。
                </div>
            `;
            return;
        }

        const rows = [];
        rows.push(['所属校区', ctx.campusName]);

        if (ctx.zoneStatus === 'assigned') {
            rows.push(['所属分区', ctx.zoneName]);
        } else if (ctx.zoneStatus === 'review') {
            rows.push(['所属分区', '归属待核（候选：' + ctx.reviewCandidates.join(' / ') + '）']);
        } else {
            rows.push(['所属分区', '校内未分区（U0）']);
            if (ctx.nearestZoneName) {
                rows.push(['邻近分区', `${ctx.nearestZoneName}（约 ${ctx.nearestZoneDist} m）`]);
            }
        }

        if (ctx.nearbyBuilding) {
            const dText = ctx.nearbyBuilding.inBuilding
                ? '位于建筑内'
                : `约 ${ctx.nearbyBuilding.distance} m`;
            rows.push(['附近建筑', `${ctx.nearbyBuilding.name}（${dText}）`]);
        } else if (ctx.nearestPlace) {
            rows.push(['附近地名', `${ctx.nearestPlace.name}（约 ${ctx.nearestPlace.distance} m）`]);
        }

        if (ctx.onRoad) {
            rows.push(['位置特征', '位于校园道路面上']);
        }

        _els.spatialBox.innerHTML = rows.map(
            ([k, v]) => `<div class="spatial-row"><span class="spatial-k">${escapeHtml(k)}</span><span class="spatial-v">${escapeHtml(v)}</span></div>`
        ).join('');
    }

    function renderEmergency(emergency) {
        if (!_els.emergencyBanner) return;
        if (!emergency) {
            _els.emergencyBanner.hidden = true;
            _els.emergencyBanner.innerHTML = '';
            return;
        }
        _els.emergencyBanner.hidden = false;
        _els.emergencyBanner.innerHTML = `
            <div class="emg-title">🚨 ${escapeHtml(emergency.title)}</div>
            ${emergency.lines.map(l => `<div class="emg-line">${escapeHtml(l)}</div>`).join('')}
        `;
    }

    function renderRecommendation(rec, backendData) {
        if (!_els.recommendBox) return;
        if (!rec && !backendData) {
            _els.recommendBox.innerHTML = '<div class="text-muted small">选择位置与故障类别后自动推荐</div>';
            renderEmergency(null);
            return;
        }

        // 若后端 /api/repair-routes/match 已上线返回结果
        if (backendData && Array.isArray(backendData.items) && backendData.items.length > 0) {
            const item = backendData.items[0];
            _els.recommendBox.innerHTML = `
                <div class="rec-header">
                    <span class="rec-dept">${escapeHtml(item.department_name || item.name)}</span>
                    <span class="source-pill api">${item.is_mock ? '后端模拟渠道' : '后端接口'}</span>
                </div>
                <div class="rec-channel">${escapeHtml(item.phone || item.online_channel_note || item.online_url || '请参考学校官方渠道')}</div>
                <div class="rec-reason">${escapeHtml(item.service_area || '由后端规则匹配返回')}</div>
            `;
            renderEmergency(rec ? rec.emergency : null);
            return;
        }

        renderEmergency(rec.emergency || null);
        if (rec.outOfScope) {
            _els.recommendBox.innerHTML = `
                <div class="rec-header">
                    <span class="rec-dept text-danger">${escapeHtml(rec.dept)}</span>
                    <span class="source-pill local">范围校验</span>
                </div>
                <div class="rec-channel">${escapeHtml(rec.channel)}</div>
                <div class="rec-reason">${escapeHtml(rec.reason)}</div>
            `;
            return;
        }

        _els.recommendBox.innerHTML = `
            <div class="rec-header">
                <span class="rec-dept">${escapeHtml(rec.dept)}</span>
                <span class="source-pill local">本地已核实规则</span>
            </div>
            <div class="rec-channel">${escapeHtml(rec.channel)}</div>
            <div class="rec-reason">${escapeHtml(rec.reason)}</div>
            ${rec.warning ? `<div class="rec-warning">ℹ ${escapeHtml(rec.warning)}</div>` : ''}
            <div class="rec-note">注：本平台提交仅作为课程教学模拟工单登记，不会自动派单至学校或物业。</div>
        `;
    }

    async function refreshRecommendation() {
        if (!_lastContext) {
            renderRecommendation(null, null);
            return;
        }
        const seq = ++_requestSeq;
        const serviceCat = _els.serviceSelect ? _els.serviceSelect.value : 'campus_lighting';
        const isEmergency = _els.emergencyCheck ? _els.emergencyCheck.checked : false;

        // 1) 先即时渲染本地空间规则结果（零等待）
        const localRec = buildLocalRecommendation(_lastContext, serviceCat, isEmergency);
        renderRecommendation(localRec, null);

        // 2) 异步尝试请求后端推荐接口（若上线则平滑升级）
        const backendData = await fetchBackendMatch(_lastContext, serviceCat);
        if (seq !== _requestSeq) return;
        if (backendData && backendData.decision === 'matched' && backendData.items && backendData.items.length) {
            renderRecommendation(localRec, backendData);
        }
    }

    let lastSuggestion = '';
    function onPointSelected(latlng, autoFillLocation) {
        _lastLatLng = latlng;
        _lastContext = analyzeLocation(latlng);
        renderSpatialContext(_lastContext);

        // 更新左侧坐标栏简短位置提示
        if (_els.coordSummary) {
            if (!_lastContext.inCampus) {
                _els.coordSummary.textContent = '位置：超出校园边界';
            } else {
                const parts = [_lastContext.campusName];
                parts.push(_lastContext.zoneName);
                if (_lastContext.nearbyBuilding) parts.push(_lastContext.nearbyBuilding.name);
                _els.coordSummary.textContent = parts.join(' · ');
            }
        }

        // 若位置描述为空且是主动选点，自动建议填写建筑或地名
        if (autoFillLocation !== false && _els.locationInput &&
            (!_els.locationInput.value.trim() || _els.locationInput.value === lastSuggestion)) {
            _els.locationInput.value = '';
            if (_lastContext.nearbyBuilding) {
                _els.locationInput.value = _lastContext.nearbyBuilding.name +
                    (_lastContext.nearbyBuilding.inBuilding ? '' : '附近');
            } else if (_lastContext.nearestPlace && _lastContext.nearestPlace.distance <= 60) {
                _els.locationInput.value = _lastContext.nearestPlace.name + '附近';
            }
            lastSuggestion = _els.locationInput.value;
        } else if (autoFillLocation === false && _els.locationInput) {
            lastSuggestion = _els.locationInput.value;
        }

        refreshRecommendation();
    }

    function getLegacyCategory() {
        const key = _els.serviceSelect ? _els.serviceSelect.value : 'campus_lighting';
        return (SERVICE_CATEGORIES[key] && SERVICE_CATEGORIES[key].legacy) || 'facility';
    }

    function getServiceCategory() {
        return _els.serviceSelect ? _els.serviceSelect.value : 'campus_lighting';
    }

    function clear() {
        _lastLatLng = null;
        _lastContext = null;
        _requestSeq++;
        if (_els.coordSummary) _els.coordSummary.textContent = '';
        renderSpatialContext(null);
        renderRecommendation(null, null);
        if (_els.emergencyCheck) _els.emergencyCheck.checked = false;
    }

    function init(els) {
        _els = els || {};
        if (_els.serviceSelect) {
            _els.serviceSelect.addEventListener('change', () => {
                refreshRecommendation();
                if (typeof _els.onCategoryChange === 'function') _els.onCategoryChange();
            });
        }
        if (_els.emergencyCheck) {
            _els.emergencyCheck.addEventListener('change', refreshRecommendation);
        }
        clear();
    }

    window.SZUMap.Report = {
        init,
        setSpatialData,
        analyzeLocation,
        onPointSelected,
        refreshRecommendation,
        getLegacyCategory,
        getServiceCategory,
        clear,
        SERVICE_CATEGORIES
    };
})();
