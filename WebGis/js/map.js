/* ==========================================================
   map.js — 地图初始化、校园数据加载、工单聚合与报修主流程
   已拆分为模块化结构：map-layers / map-buffer / map-search / map-tools
========================================================== */

window.SZUMap = window.SZUMap || {};

/* ==========================================
   第一部分：地图初始化与自定义窗格
========================================== */

const map = L.map('map', { maxZoom: 19, zoomSnap: 0.25, preferCanvas: true }).setView([22.5325, 113.9355], 16);
window.SZUMap.map = map;

// 拦截 file:// 直接打开，避免用户疑惑为何 GeoJSON 加载不出来
const IS_FILE_PROTOCOL = window.location.protocol === 'file:';
if (IS_FILE_PROTOCOL) {
    const noticeEl = document.getElementById('location-notice');
    if (noticeEl) {
        noticeEl.textContent = '检测到以本地文件（file://）直接打开，浏览器会拦截 GeoJSON 数据加载。请双击 WebGis 目录中的「启动前端预览.cmd」并通过 http://127.0.0.1:5500/index.html 访问。';
        noticeEl.hidden = false;
    }
}

L.control.scale({
    metric: true,
    imperial: false
}).addTo(map);

// 图层叠放窗格（保证绿地 < 分区 < 附属细节 < 缓冲区 < 地名标注 < 搜索高亮 < 重复工单高亮）
map.createPane('campusGreen').style.zIndex = 395;
map.createPane('campusZones').style.zIndex = 405;
map.getPane('campusZones').style.pointerEvents = 'none';
map.createPane('campusDetails').style.zIndex = 420;
map.createPane('campusNames').style.zIndex = 540;
map.getPane('campusNames').style.pointerEvents = 'none';

// 初始化拆分模块
window.SZUMap.Layers.init(
    map,
    document.getElementById('layer-panel'),
    document.getElementById('dynamic-legend')
);
window.SZUMap.Buffer.init(map);
window.SZUMap.Search.init(map, {
    box: document.getElementById('map-search-box'),
    input: document.getElementById('campus-search-input'),
    clearBtn: document.getElementById('campus-search-clear'),
    tabs: document.querySelectorAll('.search-tab[data-kind]'),
    results: document.getElementById('campus-search-results'),
    infoCard: document.getElementById('feature-info-card'),
    ficTitle: document.getElementById('fic-title'),
    ficBody: document.getElementById('fic-body'),
    ficClose: document.getElementById('fic-close'),
    ficReportBtn: document.getElementById('fic-report-btn'),
    ficClearBtn: document.getElementById('fic-clear-btn')
});
window.SZUMap.Tools.init(map, document.getElementById('map-stage'), {
    locateBtn: document.getElementById('tool-locate'),
    distBtn: document.getElementById('tool-measure-dist'),
    areaBtn: document.getElementById('tool-measure-area'),
    fullBtn: document.getElementById('tool-fullscreen'),
    clearBtn: document.getElementById('tool-clear'),
    hint: document.getElementById('measure-hint'),
    zoomBadge: document.getElementById('zoom-badge'),
    hoverCoord: document.getElementById('hover-coord')
});
window.SZUMap.Report.init({
    serviceSelect: document.getElementById('service-category'),
    emergencyCheck: document.getElementById('issue-emergency'),
    spatialBox: document.getElementById('spatial-context-box'),
    emergencyBanner: document.getElementById('emergency-banner'),
    recommendBox: document.getElementById('channel-recommend-box'),
    coordSummary: document.getElementById('coord-spatial-summary'),
    locationInput: document.getElementById('issue-location'),
    onCategoryChange: () => resetNearby()
});

// 工单聚合图层
let allIssueMarkers = [];
let activeStatus = null;
let issueLoadVersion = 0;

window.SZUMap.getAllIssueMarkers = () => allIssueMarkers;

const issuemap = L.markerClusterGroup({
    iconCreateFunction: function (cluster) {
        const markers = cluster.getAllChildMarkers();
        const pending = markers.filter(m => m.options.issueStatus === 'pending').length;
        const processing = markers.filter(m => m.options.issueStatus === 'processing').length;
        const resolved = markers.filter(m => m.options.issueStatus === 'resolved').length;

        let color;
        if (pending >= processing && pending >= resolved) color = '#e74c3c';
        else if (processing >= resolved) color = '#f39c12';
        else color = '#27ae60';

        const total = markers.length;
        return L.divIcon({
            html: `
                <div style="
                    width: 58px; height: 58px; background: white;
                    border: 3px solid ${color}; border-radius: 50%;
                    display: flex; flex-direction: column; align-items: center;
                    justify-content: center; box-shadow: 0 2px 8px rgba(0,0,0,0.25);
                ">
                    <div style="font-size: 20px; font-weight: bold; color: #333;">${total}</div>
                    <div style="font-size: 10px; white-space: nowrap;">
                        <span style="color:#e74c3c">●${pending}</span>
                        <span style="color:#f39c12">●${processing}</span>
                        <span style="color:#27ae60">●${resolved}</span>
                    </div>
                </div>
            `,
            className: 'custom-cluster',
            iconSize: [58, 58],
            iconAnchor: [29, 29]
        });
    }
});

// 列表通过工单编号跳转，地图在加载标记后定位一次。
const requestedIssueId = new URLSearchParams(window.location.search).get('issue');
let issueLocationHandled = false;
let issueLocationFocused = false;

// 选点状态
let pickMarker = null;
let selectedPoint = null;
let campusBounds = null;
let overviewZoom = null;
const narrowViewport = window.matchMedia('(max-width:760px)');
narrowViewport.addEventListener('change', () => {
    const overview = !selectedPoint && map.getZoom() === overviewZoom;
    requestAnimationFrame(() => {
        map.invalidateSize();
        if (overview && campusBounds) fitCampus();
    });
});
new ResizeObserver(() => map.invalidateSize({pan: true})).observe(map.getContainer());
const coordPanel = document.getElementById('coord-panel');

// 校园 GeoJSON 图层配置
const LAYERS = [
    { group: 'analysis', name: '功能分区',   file: 'funct_area.geojson',      pane: 'campusZones',   color: '#667e9b', fill: 0.22, weight: 1.2, enabled: false, interactive: false, opacityControl: true, defaultOpacity: 0.85 },
    { group: 'advanced', name: '绿地',       file: 'green_area.geojson',      pane: 'campusGreen',   color: '#B8D9B0', fill: 0.30, weight: 0.4 },
    { group: 'advanced', name: '水面',       file: 'water_area.geojson',      color: '#8FC5DF',        fill: 0.85, weight: 0.6 },
    { group: 'advanced', name: '道路',       file: 'road_area.geojson',       color: '#FFFFFF',        line: '#CBD5E1', fill: 1, weight: 0.5 },
    { group: 'advanced', name: '建筑',       file: 'building_area.geojson',   color: '#C5CBD4',        fill: 0.90, weight: 0.8 },
    { group: 'advanced', name: '边界',       file: 'detail_area.geojson',     color: '#984FC1',        fill: 0,    weight: 2 },
    { group: 'advanced', name: '地名标注',   file: 'ann_point.geojson',       minZoom: 15 },
    { group: 'details', name: '设施附属面', file: 'fct_attach_area.geojson', pane: 'campusDetails', color: '#a99477', fill: 0.24, weight: 0.8, minZoom: 17 },
    { group: 'details', name: '设施附属线', file: 'fct_attach_line.geojson', pane: 'campusDetails', color: '#837265', weight: 1.3, minZoom: 18, interactive: false, legendShape: 'line' },
    { group: 'details', name: '道路附属线', file: 'rd_attach_line.geojson',  pane: 'campusDetails', color: '#a39176', weight: 1,   minZoom: 18, interactive: false, legendShape: 'line' }
];

/* ==========================================
   第二部分：核心函数
========================================== */

function popupText(value) {
    const span = document.createElement('span');
    span.textContent = value;
    return span.innerHTML;
}

// 地名按原始显示级别排列，优先保留高等级地名，避开相互遮挡的文字。
function createCampusNames(geojson) {
    const group = L.layerGroup();
    const labels = geojson.features.map(feature => {
        const { name, dis_level } = feature.properties;
        const text = document.createElement('span');
        text.textContent = name;
        const width = Math.max(30, name.length * 13 + 8);
        const [lng, lat] = feature.geometry.coordinates;
        const marker = L.marker([lat, lng], {
            pane: 'campusNames', interactive: false, keyboard: false,
            icon: L.divIcon({
                className: 'campus-place-name',
                html: text,
                iconSize: [width, 20],
                iconAnchor: [width / 2, 10]
            })
        });
        return { marker, width, level: dis_level };
    }).sort((a, b) => a.level - b.level);

    function updateNames() {
        const zoom = map.getZoom();
        const size = map.getSize();
        const occupied = [];
        for (const { marker, width, level } of labels) {
            const { x, y } = map.latLngToContainerPoint(marker.getLatLng());
            const left = x - width / 2, right = x + width / 2;
            const visible = zoom >= Math.min(19, 15 + level) && right >= 0 && left <= size.x
                && y >= -10 && y <= size.y + 10
                && !occupied.some(box => left < box.right + 3 && right > box.left - 3 && Math.abs(y - box.y) < 21);
            if (visible) {
                occupied.push({ left, right, y });
                if (!group.hasLayer(marker)) group.addLayer(marker);
            } else if (group.hasLayer(marker)) {
                group.removeLayer(marker);
            }
        }
    }
    group.on('add', () => {
        updateNames();
        map.on('moveend resize', updateNames);
    });
    group.on('remove', () => {
        map.off('moveend resize', updateNames);
        group.clearLayers();
    });
    return group;
}

function createCampusLayer(cfg, geojson) {
    if (cfg.file === 'ann_point.geojson') return createCampusNames(geojson);

    const interactive = cfg.interactive !== false && cfg.name !== '边界';
    return L.geoJSON(geojson, {
        bubblingMouseEvents: false,
        pane: cfg.pane || 'overlayPane',
        interactive,
        style: feature => ({
            color: cfg.pane === 'campusZones'
                ? ({ 1: '#4584bb', 2: '#bb8153', 5: '#48896d' }[feature.properties.Type] || cfg.color)
                : cfg.line || cfg.color,
            weight: cfg.weight,
            fillColor: cfg.pane === 'campusZones' ? undefined : cfg.color,
            fillOpacity: cfg.fill
        }),
        onEachFeature: function (feature, layer) {
            if (!interactive) return;
            const p = feature.properties;
            const sourceNote = p.name_source === 'ann_point'
                ? '<br><small>名称来源：校园地名标注</small>'
                : (p.name_source === 'manual_verify_2026' ? '<br><small>名称来源：2026人工核查补全</small>' : '');

            layer.bindPopup(
                '<strong>' + popupText(p.Name || cfg.name) + '</strong>' +
                (p.address ? '<br>' + popupText(p.address) : '') +
                sourceNote
            );

            layer.on('click', function (e) {
                if (window.SZUMap.Tools.isMeasuring()) {
                    L.DomEvent.stopPropagation(e);
                    if (layer.closePopup) layer.closePopup();
                    window.SZUMap.Tools.addMeasurePoint(e.latlng);
                    return;
                }
                placeMarker(e.latlng);
            });
        }
    });
}

async function loadLayer(cfg) {
    const res = await fetch('data/' + cfg.file);
    if (!res.ok) throw new Error('GeoJSON 加载失败：' + cfg.file);
    const geojson = await res.json();

    if (cfg.file === 'building_area.geojson') {
        window.SZUMap.Search.indexBuildings(geojson);
        window.SZUMap.Report.setSpatialData('building_area', geojson);
    } else if (cfg.file === 'ann_point.geojson') {
        window.SZUMap.Search.indexPlaceNames(geojson);
        window.SZUMap.Report.setSpatialData('ann_point', geojson);
    } else if (cfg.file === 'detail_area.geojson') {
        window.SZUMap.Report.setSpatialData('detail_area', geojson);
    } else if (cfg.file === 'road_area.geojson') {
        window.SZUMap.Report.setSpatialData('road_area', geojson);
    }

    return createCampusLayer(cfg, geojson);
}

// 绿地实验只有这一处 await：等待“请求 + JSON读取”完成，再显示图层。
async function loadGreen() {
    const cfg = LAYERS.find(item => item.file === 'green_area.geojson');
    console.log('[绿地异步实验] ① 开始加载绿地');
    try {
        const geojson = await fetch('data/' + cfg.file, { cache: 'no-store' })
            .then(res => {
                if (!res.ok) throw new Error('GeoJSON 加载失败：' + cfg.file);
                return res.json();
            });
        const layer = createCampusLayer(cfg, geojson);
        window.SZUMap.Layers.registerLayer(cfg.group, cfg, layer);
        console.log('[绿地异步实验] ③ 绿地显示了');
    } catch (error) {
        window.SZUMap.Layers.addNotice(cfg.group, '绿地图层加载失败，请刷新重试');
        console.error('绿地图层加载失败，请刷新重试', error);
    }
}

// 选点并绘制 20 米缓冲区 + 自动空间位置识别与渠道推荐 (A4.1 / A4.2 / A4.3)
function placeMarker(latlng, autoFillLocation) {
    resetNearby();
    window.SZUMap.Search.clearHighlight();
    if (pickMarker) map.removeLayer(pickMarker);
    if (narrowViewport.matches && document.getElementById('report-form').hidden) document.querySelector('.sidebar').scrollTop = 0;

    selectedPoint = {
        latitude: latlng.lat,
        longitude: latlng.lng
    };
    pickMarker = L.marker(latlng).addTo(map);
    coordPanel.textContent = '纬度 ' + latlng.lat.toFixed(6) + ', 经度 ' + latlng.lng.toFixed(6);

    window.SZUMap.Buffer.showBuffer(latlng, 20);
    window.SZUMap.Report.onPointSelected(latlng, autoFillLocation);
}

function clearPickMarker() {
    if (pickMarker) {
        map.removeLayer(pickMarker);
        pickMarker = null;
    }
    selectedPoint = null;
    document.getElementById('report-form').hidden = true;
    document.getElementById('issue-location').value = '';
    coordPanel.textContent = '未选择（点击地图或搜索地点）';
    window.SZUMap.Buffer.clear();
    window.SZUMap.Report.clear();
    resetNearby();
}

function openReportAt(latlng, locationName) {
    const locInput = document.getElementById('issue-location');
    if (document.fullscreenElement) document.exitFullscreen().catch(() => {});
    document.getElementById('map-stage').classList.remove('is-fullscreen-fallback');
    if (locInput && locationName) locInput.value = locationName;
    placeMarker(latlng, false);
    const form = document.getElementById('report-form');
    form.hidden = false;
    form.scrollIntoView({ behavior: 'smooth', block: 'start' });
}

window.SZUMap.placeMarker = placeMarker;
window.SZUMap.clearPickMarker = clearPickMarker;
window.SZUMap.openReportAt = openReportAt;

function getissuecolor(status) {
    if (status === 'pending') return '#e74c3c';
    if (status === 'processing') return '#f39c12';
    if (status === 'resolved') return '#27ae60';
    return '#808080';
}

function getStatusBadgeClass(status) {
    if (status === 'pending') return 'text-bg-danger';
    if (status === 'processing') return 'text-bg-warning';
    if (status === 'resolved') return 'text-bg-success';
    return 'text-bg-secondary';
}

function applyIssueFilter() {
    const visible = activeStatus === null
        ? allIssueMarkers
        : allIssueMarkers.filter(m => m.options.issueStatus === activeStatus);
    issuemap.clearLayers();
    issuemap.addLayers(visible);
}

function updateIssueStats(issues) {
    document.getElementById('total-count').textContent = issues.length;
    document.getElementById('pending-count').textContent = issues.filter(i => i.status === 'pending').length;
    document.getElementById('processing-count').textContent = issues.filter(i => i.status === 'processing').length;
    document.getElementById('resolved-count').textContent = issues.filter(i => i.status === 'resolved').length;
}

function fitCampus() {
    const compact = map.getSize().x < 530;
    map.fitBounds(campusBounds, {
        paddingTopLeft: compact ? [15, 85] : [22, 58],
        paddingBottomRight: compact ? [48, 50] : [65, 34],
        maxZoom: 17, animate: false
    });
    overviewZoom = map.getZoom();
}

function locateRequestedIssue() {
    if (!requestedIssueId || issueLocationHandled) return;
    issueLocationHandled = true;
    const marker = allIssueMarkers.find(item => String(item.options.issueId) === requestedIssueId);
    const notice = document.getElementById('location-notice');
    if (!marker) {
        notice.textContent = '找不到这条工单，请返回工单管理核对。';
        notice.hidden = false;
        if (campusBounds) fitCampus();
        return;
    }
    issueLocationFocused = true;
    if (!map.hasLayer(issuemap)) issuemap.addTo(map);
    if (activeStatus !== null && activeStatus !== marker.options.issueStatus) {
        activeStatus = null;
        syncIssueFilterHighlights();
        applyIssueFilter();
    }
    map.setView(marker.getLatLng(), map.getMaxZoom(), { animate: false });
    issuemap.zoomToShowLayer(marker, () => marker.openPopup());
}

function fetchWithTimeout(url, timeoutMs) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    return fetch(url, { signal: controller.signal }).finally(() => clearTimeout(timer));
}

function showSoftBackendNotice() {
    const notice = document.getElementById('location-notice');
    if (!notice || !notice.hidden) return;
    notice.textContent = '工单服务未连接，校园地图和地点搜索仍可使用。';
    document.querySelectorAll('.stats-filter strong').forEach(el => el.textContent = '—');
    notice.hidden = false;
}

async function loadIssues() {
    if (IS_FILE_PROTOCOL) return;
    const version = ++issueLoadVersion;
    try {
        const res = await fetchWithTimeout(API + '/api/issues', 1600);
        if (!res.ok) throw new Error('工单接口请求失败：' + res.status);
        const issues = await res.json();
        if (version !== issueLoadVersion) return;

        const notice = document.getElementById('location-notice');
        if (notice.textContent.startsWith('工单服务未连接')) notice.hidden = true;
        updateIssueStats(issues);
        allIssueMarkers = issues.map(issue => {
            const lat = Number(issue.latitude);
            const lng = Number(issue.longitude);
            const color = getissuecolor(issue.status);
            const issueIcon = L.divIcon({
                html: `<div style="width:16px;height:16px;background:${color};border:2px solid white;border-radius:50%;box-shadow:0 1px 5px rgba(0,0,0,0.4);"></div>`,
                className: 'issue-marker',
                iconSize: [20, 20],
                iconAnchor: [10, 10]
            });

            const marker = L.marker([lat, lng], { icon: issueIcon });
            marker.options.issueStatus = issue.status;
            marker.options.issueId = issue.id;
            marker.options.issueData = issue;

            marker.bindPopup(`
                <div class="issue-popup">
                    <h5>工单详情</h5>
                    <hr style="margin:6px 0;">
                    <p>${issue.is_mock ? '教学模拟工单' : '工单'} #${issue.id}</p>
                    <p>上报时间：${popupText(new Date(issue.created_at).toLocaleString('zh-CN', { timeZone: 'Asia/Shanghai' }))}</p>
                    <p>位置：${popupText(issue.location_description || '未填写')}</p>
                    <p>工单标题：${popupText(issue.title)}</p>
                    <p>工单类别：${getCategoryName(issue.category)}</p>
                    <p>工单状态：<span class="badge ${getStatusBadgeClass(issue.status)}">${getStatusName(issue.status)}</span></p>
                    <p>问题描述：${popupText(issue.description || '暂无描述')}</p>
                </div>
            `);
            return marker;
        });
        applyIssueFilter();
        locateRequestedIssue();
    } catch (error) {
        showSoftBackendNotice();
        issueLocationHandled = true;
        if (requestedIssueId && campusBounds) fitCampus();
        console.warn('工单暂未加载（后端可能尚未启动）：', error.message || error);
    }
}

async function loadFacilityPoints() {
    if (IS_FILE_PROTOCOL) return;
    try {
        const response = await fetchWithTimeout(API + '/api/facilities', 1600);
        if (!response.ok) throw new Error('HTTP ' + response.status);
        const facilities = await response.json();
        window.SZUMap.Search.indexFacilities(facilities);

        const group = L.layerGroup();
        for (const f of facilities) {
            const marker = L.circleMarker([f.latitude, f.longitude], {
                bubblingMouseEvents: false, radius: 6, color: '#165b66', weight: 2, fillColor: '#61cfc2', fillOpacity: 1
            });
            marker.bindPopup('<strong>' + popupText(f.name) + '</strong><br>设施编号：' + f.id
                + '<br>类别：' + popupText(getCategoryName(f.category))
                + '<br>经纬度：' + f.longitude + '，' + f.latitude
                + '<br>数据来源：' + popupText(f.source) + (f.is_mock ? '（教学模拟）' : ''));
            marker.on('click', function (e) {
                if (window.SZUMap.Tools.isMeasuring()) {
                    L.DomEvent.stopPropagation(e);
                    if (marker.closePopup) marker.closePopup();
                    window.SZUMap.Tools.addMeasurePoint(marker.getLatLng());
                    return;
                }
                placeMarker(marker.getLatLng());
            });
            marker.addTo(group);
        }
        window.SZUMap.Layers.registerLayer('business', {
            name: '公共设施点',
            color: '#165b66',
            fillColor: '#61cfc2',
            legendShape: 'circle',
            enabled: true
        }, group);
    } catch (error) {
        window.SZUMap.Search.facilityUnavailable();
        window.SZUMap.Layers.addNotice('business', '设施服务未连接，公共设施点暂不可用');
    }
}

/* ==========================================
   第三部分：事件绑定和程序启动
========================================== */

map.on('click', function (e) {
    if (window.SZUMap.Tools.isMeasuring()) return;
    placeMarker(e.latlng);
});

// 静默加载 A1 生成的 14 个统计/分区单元供空间位置识别使用（不增加图层面板负担）
if (!IS_FILE_PROTOCOL) {
    fetch('data/zone_units.geojson')
        .then(res => (res.ok ? res.json() : null))
        .then(geojson => {
            if (geojson) {
                window.SZUMap.Report.setSpatialData('zone_units', geojson);
                if (selectedPoint) window.SZUMap.Report.onPointSelected({ lat: selectedPoint.latitude, lng: selectedPoint.longitude }, false);
            }
        })
        .catch(err => console.warn('zone_units.geojson 静默加载失败：', err));

    loadGreen();
    console.log('[绿地异步实验] ② 页面继续执行');

    (async function () {
        const DETAIL_FILES = new Set(['fct_attach_area.geojson', 'fct_attach_line.geojson', 'rd_attach_line.geojson']);
        const coreConfigs = LAYERS.filter(cfg => cfg.file !== 'green_area.geojson' && !DETAIL_FILES.has(cfg.file));
        const detailConfigs = LAYERS.filter(cfg => DETAIL_FILES.has(cfg.file));

        // 第一批：核心校园底图要素并行加载（首屏秒开）
        const coreResults = await Promise.allSettled(
            coreConfigs.map(cfg => loadLayer(cfg).then(layer => ({ cfg, layer })))
        );
        coreResults.forEach((res, idx) => {
            const cfg = coreConfigs[idx];
            if (res.status === 'fulfilled') {
                window.SZUMap.Layers.registerLayer(cfg.group, cfg, res.value.layer);
                if (cfg.file === 'detail_area.geojson') {
                    campusBounds = res.value.layer.getBounds();
                    if (!requestedIssueId || (issueLocationHandled && !issueLocationFocused)) {
                        fitCampus();
                    }
                }
            } else {
                window.SZUMap.Layers.addNotice(cfg.group, cfg.name + '图层加载失败');
                console.error(cfg.name + '图层加载失败', res.reason);
            }
        });

        window.SZUMap.Layers.registerLayer('business', {
            name: '报修工单',
            color: '#e74c3c',
            fillColor: '#e74c3c',
            legendShape: 'circle',
            enabled: true,
            opacityControl: false
        }, issuemap);
        loadFacilityPoints();

        // 第二批：2,700+ 高缩放细节要素按需懒加载（首次放大至 17 级或展开图层面板时拉取）
        let detailsLoaded = false;
        async function loadDetailLayersOnce() {
            if (detailsLoaded) return;
            detailsLoaded = true;
            map.off('zoomend', onZoomForDetails);
            const results = await Promise.allSettled(
                detailConfigs.map(cfg => loadLayer(cfg).then(layer => ({ cfg, layer })))
            );
            results.forEach((res, idx) => {
                const cfg = detailConfigs[idx];
                if (res.status === 'fulfilled') {
                    window.SZUMap.Layers.registerLayer(cfg.group, cfg, res.value.layer);
                } else {
                    window.SZUMap.Layers.addNotice(cfg.group, cfg.name + '图层加载失败');
                    console.error(cfg.name + '图层加载失败', res.reason);
                }
            });
        }
        function onZoomForDetails() {
            if (map.getZoom() >= 17) loadDetailLayersOnce();
        }
        map.on('zoomend', onZoomForDetails);
        const layerBtn = document.getElementById('tool-layers');
        if (layerBtn) layerBtn.addEventListener('click', loadDetailLayersOnce, { once: true });
        if (map.getZoom() >= 17) loadDetailLayersOnce();
    })();
}

// 工单状态筛选控件
const issueFilterControls = document.querySelectorAll('.status-filter[data-status], .stats-filter[data-status]');

function syncIssueFilterHighlights() {
    const selectedStatus = activeStatus === null ? 'all' : activeStatus;
    issueFilterControls.forEach(control => {
        const selected = control.dataset.status === selectedStatus;
        control.setAttribute('aria-pressed', String(selected));
        control.classList.toggle('active', selected);
        control.classList.toggle('bg-primary-subtle', selected);
    });
}

issueFilterControls.forEach(control => {
    control.tabIndex = 0;
    control.setAttribute('role','button');
    control.addEventListener('keydown', e => {
        if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); control.click(); }
    });
    control.addEventListener('click', () => {
        const status = control.dataset.status;
        activeStatus = (status === 'all' || status === activeStatus) ? null : status;
        syncIssueFilterHighlights();
        applyIssueFilter();
    });
});

syncIssueFilterHighlights();
loadIssues();

// 智能报修表单与 20 米查重交互
const reportForm = document.getElementById('report-form');
const submitIssue = document.getElementById('submit-issue');
const cancelReport = document.getElementById('cancel-report');
const nearbyResult = document.getElementById('nearby-result');
let confirmedMatches = '';
let pointVersion = 0;

function resetNearby() {
    pointVersion++;
    window.SZUMap.Buffer.clearDuplicates();
    confirmedMatches = '';
    if (nearbyResult) nearbyResult.textContent = '提交时自动检测 20m 内同类未解决工单';
    if (submitIssue) submitIssue.textContent = '确认提交';
}

document.getElementById('report-btn').addEventListener('click', function () {
    if (selectedPoint === null) {
        alert('请先在地图上选择巡检问题的位置（或通过搜索框一键报修）！');
        return;
    }
    reportForm.hidden = false;
    window.SZUMap.Report.refreshRecommendation();
    reportForm.scrollIntoView({ behavior: 'smooth', block: 'start' });
});

cancelReport.addEventListener('click', function () {
    reportForm.hidden = true;
    for (const id of ['issue-title', 'issue-description', 'issue-location']) {
        document.getElementById(id).value = '';
    }
    clearPickMarker();
});

submitIssue.addEventListener('click', async function () {
    if (!selectedPoint || submitIssue.disabled) return;
    const legacyCategory = window.SZUMap.Report.getLegacyCategory();
    const issue = {
        category: legacyCategory,
        source: document.getElementById('issue-source').value,
        title: document.getElementById('issue-title').value.trim(),
        description: document.getElementById('issue-description').value.trim(),
        location_description: document.getElementById('issue-location').value.trim(),
        latitude: selectedPoint.latitude,
        longitude: selectedPoint.longitude,
        is_mock: true
    };
    if (!issue.title || !issue.description) {
        nearbyResult.textContent = '请填写工单标题和问题描述。';
        confirmedMatches = '';
        submitIssue.textContent = '确认提交';
        return;
    }
    const version = pointVersion;
    submitIssue.disabled = true;
    try {
        const params = new URLSearchParams({
            lat: issue.latitude, lng: issue.longitude, category: issue.category, radius: 20
        });
        const check = await fetch(API + '/api/issues/nearby?' + params, { cache: 'no-store' });
        if (!check.ok) throw new Error('附近工单查询失败，请重试。');
        const nearby = await check.json();
        if (version !== pointVersion) return;

        const signature = nearby.items.map(item => item.id).join(',');
        if (nearby.count > 0 && signature !== confirmedMatches) {
            // 在地图 20 米缓冲区内高亮疑似重复工单及距离连线 (A4.1)
            window.SZUMap.Buffer.highlightDuplicates(selectedPoint, nearby.items);

            nearbyResult.textContent = '⚠ 20 米内发现 ' + nearby.count + ' 条同类未解决工单：';
            for (const item of nearby.items) {
                const canView = allIssueMarkers.some(m => String(m.options.issueId) === String(item.id));
                const link = document.createElement(canView ? 'a' : 'span');
                link.className = 'd-block';
                link.href = 'issues.html?issue=' + encodeURIComponent(item.id);
                link.target = '_blank';
                link.rel = 'noopener';
                link.textContent = (canView ? '查看 #' + item.id : '附近工单') + ' · ' + getStatusName(item.status) + ' · ' + item.distance_m + ' 米';
                nearbyResult.append(link);
            }
            nearbyResult.scrollIntoView({block: 'nearest'});
            confirmedMatches = signature;
            submitIssue.textContent = '仍要提交新工单';
            return;
        }

        const response = await fetch(API + '/api/issues', {
            method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(issue)
        });
        if (!response.ok) throw new Error('工单创建失败，请检查填写内容后重试。');
        const result = await response.json();
        if (pointVersion === version) {
            reportForm.hidden = true;
            for (const id of ['issue-title', 'issue-description', 'issue-location']) {
                document.getElementById(id).value = '';
            }
            clearPickMarker();
        }
        await loadIssues();
        alert('已登记教学模拟工单 #' + result.id);
    } catch (error) {
        if (pointVersion === version) {
            resetNearby();
            nearbyResult.textContent = error instanceof TypeError
                ? '无法连接工单服务，请启动后端后重试。填写的内容已保留。' : error.message;
        }
    } finally {
        submitIssue.disabled = false;
    }
});

window.addEventListener('pageshow', function (event) {
    if (event.persisted) loadIssues();
});
window.addEventListener('storage', function (event) {
    if (event.key === 'campus-issues-updated') loadIssues();
});

document.getElementById('reset-map-btn').addEventListener('click', function () {
    if (campusBounds) {
        fitCampus();
    }
});

// 右上角「图层」悬浮面板开关
(function bindLayerPopover() {
    const toggleBtn = document.getElementById('tool-layers');
    const popover = document.getElementById('layer-popover');
    const closeBtn = document.getElementById('layer-popover-close');
    if (!toggleBtn || !popover) return;

    function setOpen(open) {
        popover.hidden = !open;
        toggleBtn.classList.toggle('active', open);
        toggleBtn.setAttribute('aria-expanded', String(open));
    }

    toggleBtn.addEventListener('click', e => {
        e.stopPropagation();
        setOpen(popover.hidden);
    });
    if (closeBtn) closeBtn.addEventListener('click', () => setOpen(false));
    document.addEventListener('click', e => {
        if (!popover.hidden && !popover.contains(e.target) && e.target !== toggleBtn) {
            setOpen(false);
        }
    });
    document.addEventListener('keydown', e => {
        if (e.key === 'Escape' && !popover.hidden) setOpen(false);
    });
})();
