/* ==========================================================
   map-buffer.js — A4.1 20米缓冲区可视化与疑似重复工单高亮
========================================================== */
(function () {
    'use strict';

    window.SZUMap = window.SZUMap || {};

    let _map = null;
    let _bufferGroup = null;
    let _dupGroup = null;

    function escapeHtml(value) {
        const span = document.createElement('span');
        span.textContent = value === undefined || value === null ? '' : String(value);
        return span.innerHTML;
    }

    function offsetEast(latlng, meters) {
        const lat = latlng.lat;
        const dLng = meters / (111320 * Math.cos(lat * Math.PI / 180));
        return L.latLng(lat, latlng.lng + dLng);
    }

    function init(map) {
        _map = map;
        if (!_map.getPane('bufferPane')) {
            _map.createPane('bufferPane').style.zIndex = 440;
            _map.getPane('bufferPane').style.pointerEvents = 'none';
        }
        if (!_map.getPane('dupHighlightPane')) {
            _map.createPane('dupHighlightPane').style.zIndex = 630;
        }

        _bufferGroup = L.layerGroup();
        _dupGroup = L.layerGroup().addTo(_map);

        if (window.SZUMap.Layers) {
            window.SZUMap.Layers.registerLayer('analysis', {
                name: '20 米查重范围', pane: 'bufferPane',
                color: '#206bc4',
                fill: 0.14,
                legendShape: 'circle',
                enabled: true,
                opacityControl: true,
                defaultOpacity: 0.9
            }, _bufferGroup);
        } else {
            _bufferGroup.addTo(_map);
        }
    }

    function showBuffer(latlng, radiusMeters = 20) {
        if (!_map || !_bufferGroup) return;
        _bufferGroup.clearLayers();
        _dupGroup.clearLayers();

        const ll = L.latLng(latlng.lat !== undefined ? latlng.lat : latlng.latitude,
                            latlng.lng !== undefined ? latlng.lng : latlng.longitude);

        L.circle(ll, {
            pane: 'bufferPane',
            radius: radiusMeters,
            color: '#206bc4',
            weight: 2,
            dashArray: '6, 5',
            fillColor: '#3b82f6',
            fillOpacity: 0.14,
            interactive: false
        }).addTo(_bufferGroup);

        const edge = offsetEast(ll, radiusMeters);
        L.polyline([ll, edge], {
            pane: 'bufferPane',
            color: '#1d4ed8',
            weight: 1.5,
            dashArray: '3, 3',
            interactive: false
        }).addTo(_bufferGroup);

        const mid = L.latLng(ll.lat, (ll.lng + edge.lng) / 2);
        L.marker(mid, {
            pane: 'bufferPane',
            interactive: false,
            icon: L.divIcon({
                className: '',
                html: `<span class="buffer-radius-label">R = ${radiusMeters}m</span>`,
                iconSize: [60, 18],
                iconAnchor: [-10, 0]
            })
        }).addTo(_bufferGroup);

        window.SZUMap.Layers.updateLegend();
    }

    function highlightDuplicates(originPoint, items) {
        if (!_map || !_dupGroup) return;
        _dupGroup.clearLayers();
        if (!Array.isArray(items) || !items.length) return;

        const origin = L.latLng(
            originPoint.lat !== undefined ? originPoint.lat : originPoint.latitude,
            originPoint.lng !== undefined ? originPoint.lng : originPoint.longitude
        );

        const allMarkers = typeof window.SZUMap.getAllIssueMarkers === 'function'
            ? window.SZUMap.getAllIssueMarkers()
            : [];

        const boundsPoints = [origin];

        for (const item of items) {
            let targetLatLng = null;
            let issueMeta = null;

            if (Number.isFinite(item.latitude) && Number.isFinite(item.longitude)) {
                targetLatLng = L.latLng(Number(item.latitude), Number(item.longitude));
            }
            const existing = allMarkers.find(m => String(m.options.issueId) === String(item.id));
            if (existing) {
                if (!targetLatLng) targetLatLng = existing.getLatLng();
                issueMeta = existing.options.issueData || null;
            }
            if (!targetLatLng || !existing) continue;

            boundsPoints.push(targetLatLng);

            L.polyline([origin, targetLatLng], {
                pane: 'dupHighlightPane',
                color: '#dc2626',
                weight: 2,
                dashArray: '4, 4',
                interactive: false
            }).addTo(_dupGroup);

            const mid = L.latLng(
                (origin.lat + targetLatLng.lat) / 2,
                (origin.lng + targetLatLng.lng) / 2
            );
            const distText = item.distance_m !== undefined ? Number(item.distance_m).toFixed(1) + ' m' : '';
            if (distText) {
                L.marker(mid, {
                    pane: 'dupHighlightPane',
                    interactive: false,
                    icon: L.divIcon({
                        className: '',
                        html: `<span class="dup-dist-label">${escapeHtml(distText)}</span>`,
                        iconSize: [52, 18],
                        iconAnchor: [26, 9]
                    })
                }).addTo(_dupGroup);
            }

            const pulseMarker = L.marker(targetLatLng, {
                pane: 'dupHighlightPane',
                icon: L.divIcon({
                    className: '',
                    html: '<div class="dup-pulse-marker"><span class="dup-pulse-ring"></span><span class="dup-pulse-core"></span></div>',
                    iconSize: [28, 28],
                    iconAnchor: [14, 14]
                })
            });

            const statusText = typeof displayStatusName === 'function' ? displayStatusName(item.status) : item.status;
            const catCode = item.category || (issueMeta && issueMeta.category) || '';
            const catText = typeof getCategoryName === 'function' && catCode ? getCategoryName(catCode) : '';
            const titleText = item.title || (issueMeta && issueMeta.title) || '疑似重复工单';
            const locText = item.location_description || (issueMeta && issueMeta.location_description) || '未填写';

            pulseMarker.bindPopup(`
                <div class="issue-popup">
                    <h5 style="color:#b91c1c;">⚠ 疑似重复工单 #${escapeHtml(item.id)}</h5>
                    <p><strong>距离当前选点：</strong>${escapeHtml(distText || '≤ 20 m')}</p>
                    <p><strong>工单状态：</strong>${escapeHtml(statusText)}</p>
                    ${catText ? `<p><strong>问题类别：</strong>${escapeHtml(catText)}</p>` : ''}
                    <p><strong>工单标题：</strong>${escapeHtml(titleText)}</p>
                    <p><strong>位置描述：</strong>${escapeHtml(locText)}</p>
                    <a href="issues.html?issue=${encodeURIComponent(item.id)}" target="_blank" rel="noopener">查看允许访问的工单详情 →</a>
                </div>
            `);
            pulseMarker.addTo(_dupGroup);
        }

        if (boundsPoints.length > 1) {
            _map.fitBounds(L.latLngBounds(boundsPoints), {
                padding: [80, 80],
                maxZoom: 19
            });
        }
    }

    function clear() {
        if (_bufferGroup) _bufferGroup.clearLayers();
        if (_dupGroup) _dupGroup.clearLayers();
        window.SZUMap.Layers.updateLegend();
    }

    window.SZUMap.Buffer = {
        init,
        showBuffer,
        highlightDuplicates,
        clearDuplicates: () => _dupGroup.clearLayers(),
        clear
    };
})();
