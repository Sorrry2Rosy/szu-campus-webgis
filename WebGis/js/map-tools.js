/* ==========================================================
   map-tools.js — A3.3 地图工具（定位、距离量测、面积量测、全屏、清除临时图形）
   & 实时缩放级别 / 鼠标悬停坐标显示
========================================================== */
(function () {
    'use strict';

    window.SZUMap = window.SZUMap || {};

    let _map = null;
    let _stageEl = null;
    let _measureGroup = null;
    let _locateGroup = null;
    let locateVersion = 0;
    let _pending = null;
    let _mode = null; // null | 'distance' | 'area'
    let _points = [];
    let _previewLayer = null;
    let _activeLayer = null;
    let _els = {};

    function formatDistance(m) {
        return m >= 1000 ? (m / 1000).toFixed(2) + ' km' : m.toFixed(1) + ' m';
    }

    // WGS84 球面多边形面积近似计算（平方米，校园尺度精度充足）
    function geodesicArea(latlngs) {
        if (!latlngs || latlngs.length < 3) return 0;
        const R = 6378137;
        const d2r = Math.PI / 180;
        let area = 0;
        const n = latlngs.length;
        for (let i = 0; i < n; i++) {
            const p1 = latlngs[i];
            const p2 = latlngs[(i + 1) % n];
            area += ((p2.lng - p1.lng) * d2r) * (2 + Math.sin(p1.lat * d2r) + Math.sin(p2.lat * d2r));
        }
        return Math.abs(area * R * R / 2);
    }

    function formatArea(m2) {
        if (m2 >= 10000) return `${(m2 / 10000).toFixed(3)} 公顷 (${Math.round(m2)} m²)`;
        return `${m2.toFixed(1)} m²`;
    }

    function setHint(text) {
        if (!_els.hint) return;
        _els.hint.textContent = text || '';
        _els.hint.classList.toggle('visible', Boolean(text));
    }

    function setMeasureCursorAndPopup(measuring) {
        if (!_map) return;
        _map.getContainer().style.cursor = measuring ? 'crosshair' : '';
        const panes = ['overlayPane', 'campusGreen', 'campusDetails'];
        for (const pName of panes) {
            const pane = _map.getPane(pName);
            if (pane) pane.style.pointerEvents = measuring ? 'none' : '';
        }
    }

    function syncButtons() {
        if (_els.distBtn) _els.distBtn.classList.toggle('active', _mode === 'distance');
        if (_els.areaBtn) _els.areaBtn.classList.toggle('active', _mode === 'area');
        setMeasureCursorAndPopup(Boolean(_mode));
    }

    function stopMeasure(finish) {
        if (_previewLayer) {
            _measureGroup.removeLayer(_previewLayer);
            _previewLayer = null;
        }
        if (_pending && (!finish || _points.length < (_mode === 'area' ? 3 : 2))) {
            _measureGroup.removeLayer(_pending);
        }
        _pending = null;
        if (finish && _mode === 'distance' && _points.length >= 2) {
            let total = 0;
            for (let i = 1; i < _points.length; i++) total += _points[i - 1].distanceTo(_points[i]);
            L.marker(_points[_points.length - 1], {
                interactive: false,
                icon: L.divIcon({
                    className: '',
                    html: `<span class="measure-label total">总长 ${formatDistance(total)}</span>`,
                    iconSize: [100, 20],
                    iconAnchor: [50, -6]
                })
            }).addTo(_measureGroup);
        } else if (finish && _mode === 'area' && _points.length >= 3) {
            const area = geodesicArea(_points);
            const center = L.latLngBounds(_points).getCenter();
            L.marker(center, {
                interactive: false,
                icon: L.divIcon({
                    className: '',
                    html: `<span class="measure-label total">${formatArea(area)}</span>`,
                    iconSize: [140, 20],
                    iconAnchor: [70, 10]
                })
            }).addTo(_measureGroup);
        }
        _mode = null;
        _points = [];
        _activeLayer = null;
        if (_map) _map.doubleClickZoom.enable();
        setHint('');
        syncButtons();
    }

    function startMeasure(mode) {
        if (_mode === mode) {
            stopMeasure(true);
            return;
        }
        stopMeasure(false);
        _map.closePopup();
        window.SZUMap.Search.clearHighlight();
        _pending = L.layerGroup().addTo(_measureGroup);
        locateVersion++;
        _mode = mode;
        _points = [];
        _activeLayer = null;
        _map.doubleClickZoom.disable();
        setHint(mode === 'distance'
            ? '距离量测：点击添加节点，再次点工具完成，Esc 取消'
            : '面积量测：至少点击 3 个点，再次点工具完成，Esc 取消');
        syncButtons();
    }

    function addMeasurePoint(pt) {
        if (!_mode) return;
        if (_points.length && _points[_points.length-1].distanceTo(pt) < 0.05) return;
        _points.push(pt);

        L.circleMarker(pt, {
            radius: 4, color: '#194f83', weight: 2, fillColor: '#fff', fillOpacity: 1, interactive: false
        }).addTo(_pending);

        if (_mode === 'distance') {
            if (!_activeLayer) {
                _activeLayer = L.polyline([pt], { color: '#194f83', weight: 3, interactive: false }).addTo(_pending);
            } else {
                _activeLayer.addLatLng(pt);
                const prev = _points[_points.length - 2];
                const seg = prev.distanceTo(pt);
                const mid = L.latLng((prev.lat + pt.lat) / 2, (prev.lng + pt.lng) / 2);
                L.marker(mid, {
                    interactive: false,
                    icon: L.divIcon({
                        className: '',
                        html: `<span class="measure-label">${formatDistance(seg)}</span>`,
                        iconSize: [60, 18],
                        iconAnchor: [30, 9]
                    })
                }).addTo(_pending);
            }
        } else if (_mode === 'area') {
            if (!_activeLayer) {
                _activeLayer = L.polygon([pt], {
                    color: '#194f83', weight: 2.5, fillColor: '#3b82f6', fillOpacity: 0.2, interactive: false
                }).addTo(_pending);
            } else {
                _activeLayer.setLatLngs(_points);
            }
        }
    }

    function onMapClick(e) {
        addMeasurePoint(e.latlng);
    }

    function onMapMove(e) {
        if (_els.hoverCoord) {
            _els.hoverCoord.textContent = `${e.latlng.lat.toFixed(6)}, ${e.latlng.lng.toFixed(6)}`;
        }
        if (!_mode || !_points.length) return;
        if (_previewLayer) _measureGroup.removeLayer(_previewLayer);
        if (_mode === 'distance') {
            _previewLayer = L.polyline([_points[_points.length - 1], e.latlng], {
                color: '#194f83', weight: 2, dashArray: '5, 5', interactive: false
            }).addTo(_measureGroup);
        } else if (_mode === 'area') {
            _previewLayer = L.polygon([..._points, e.latlng], {
                color: '#194f83', weight: 1.5, dashArray: '5, 5', fillColor: '#3b82f6', fillOpacity: 0.1, interactive: false
            }).addTo(_measureGroup);
        }
    }

    function locateMe() {
        if (!navigator.geolocation) {
            alert('当前浏览器不支持地理定位功能。');
            return;
        }
        if (_mode) stopMeasure(false);
        const version = ++locateVersion;
        setHint('正在获取当前位置…');
        navigator.geolocation.getCurrentPosition(
            pos => {
                if (version !== locateVersion) return;
                setHint('');
                _locateGroup.clearLayers();
                const ll = L.latLng(pos.coords.latitude, pos.coords.longitude);
                const acc = pos.coords.accuracy || 20;
                L.circle(ll, {
                    radius: acc, color: '#2563eb', weight: 1.5, fillColor: '#60a5fa', fillOpacity: 0.2, interactive: false
                }).addTo(_locateGroup);
                L.circleMarker(ll, {
                    radius: 7, color: '#fff', weight: 2, fillColor: '#2563eb', fillOpacity: 1
                }).bindPopup(`<strong>当前位置</strong><br>纬度 ${ll.lat.toFixed(6)}，经度 ${ll.lng.toFixed(6)}<br>定位精度约 ${Math.round(acc)} m`).addTo(_locateGroup);
                _map.setView(ll, Math.max(_map.getZoom(), 17));
            },
            err => {
                if (version !== locateVersion) return;
                setHint('');
                const msg = err.code === 1 ? '已拒绝位置权限，请在浏览器地址栏允许定位。'
                    : err.code === 2 ? '无法获取位置信息，请检查网络或定位服务。'
                    : '定位超时，请稍后重试。';
                alert(msg);
            },
            { enableHighAccuracy: true, timeout: 8000 }
        );
    }

    function toggleFullscreen() {
        if (!_stageEl) return;
        const isNativeFull = Boolean(document.fullscreenElement);
        if (isNativeFull) {
            document.exitFullscreen().catch(() => {});
            return;
        }
        if (_stageEl.classList.contains('is-fullscreen-fallback')) {
            _stageEl.classList.remove('is-fullscreen-fallback');
            setTimeout(() => _map.invalidateSize(), 100);
            return;
        }
        if (_stageEl.requestFullscreen) {
            _stageEl.requestFullscreen().catch(() => {
                _stageEl.classList.toggle('is-fullscreen-fallback');
                setTimeout(() => _map.invalidateSize(), 100);
            });
        } else {
            _stageEl.classList.toggle('is-fullscreen-fallback');
            setTimeout(() => _map.invalidateSize(), 100);
        }
    }

    function clearAllTemp() {
        stopMeasure(false);
        locateVersion++;
        _measureGroup.clearLayers();
        _map.closePopup();
        _locateGroup.clearLayers();
        document.getElementById('campus-search-clear').click();
        if (window.SZUMap.Search) window.SZUMap.Search.clearHighlight();
        if (typeof window.SZUMap.clearPickMarker === 'function') window.SZUMap.clearPickMarker();
    }

    function updateZoomBadge() {
        if (_els.zoomBadge && _map) {
            _els.zoomBadge.textContent = 'Z' + _map.getZoom();
        }
    }

    function init(map, stageEl, els) {
        _map = map;
        _stageEl = stageEl;
        _els = els || {};
        _measureGroup = L.layerGroup().addTo(_map);
        _locateGroup = L.layerGroup().addTo(_map);

        if (_els.locateBtn) _els.locateBtn.addEventListener('click', locateMe);
        if (_els.distBtn) _els.distBtn.addEventListener('click', () => startMeasure('distance'));
        if (_els.areaBtn) _els.areaBtn.addEventListener('click', () => startMeasure('area'));
        if (_els.fullBtn) _els.fullBtn.addEventListener('click', toggleFullscreen);
        if (_els.clearBtn) _els.clearBtn.addEventListener('click', clearAllTemp);

        _map.on('click', onMapClick);
        _map.on('mousemove', onMapMove);
        _map.on('dblclick', () => {
            if (_mode) stopMeasure(true);
        });
        _map.on('zoomend', updateZoomBadge);
        document.addEventListener('fullscreenchange', () => {
            setTimeout(() => _map.invalidateSize(), 120);
        });
        document.addEventListener('keydown', e => {
            if (e.key === 'Escape' && _mode) stopMeasure(false);
            if (e.key === 'Escape' && _stageEl.classList.contains('is-fullscreen-fallback')) toggleFullscreen();
            if (e.key === 'Enter' && _mode && !e.target.closest('input,select,textarea,button,[role=button]')) stopMeasure(true);
        });

        updateZoomBadge();
    }

    window.SZUMap.Tools = {
        init,
        isMeasuring: () => Boolean(_mode),
        addMeasurePoint,
        cancelMeasure: () => { if (_mode) stopMeasure(false); },
        clearAllTemp,
        locateMe,
        toggleFullscreen
    };
})();
