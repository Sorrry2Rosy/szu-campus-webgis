/* ==========================================================
   map-search.js — A3.1 校园地点搜索、分类筛选、多面轮廓高亮与一键报修
   支持：建筑（按 Name 聚合去重）、地名标注、公共设施点，并预留高德 POI 扩展接口
========================================================== */
(function () {
    'use strict';

    window.SZUMap = window.SZUMap || {};

    let _map = null;
    let _els = {};
    let _highlightGroup = null;
    let _activeTab = 'all';
    let _buildings = [];
    let _placeNames = [];
    let _facilities = [];
    let facilityStatus = '设施数据加载中…';
    function refreshResults() {
        if (_els.box.classList.contains('has-results')) renderResults();
    }
    function facilityUnavailable() {
        facilityStatus = '设施服务未连接，请先启动后端。';
        refreshResults();
    }
    let _externalProviders = [];
    let _currentFocusedItem = null;

    const TYPE_LABELS = {
        1000: '综合建筑/构筑物',
        1201: '住宅/宿舍楼',
        1300: '公共建筑',
        1303: '教学科研/办公楼',
        1307: '文体场馆',
        1312: '餐饮服务楼'
    };

    function escapeHtml(val) {
        const span = document.createElement('span');
        span.textContent = val === undefined || val === null ? '' : String(val);
        return span.innerHTML;
    }

    // 在面内找一条较宽的水平截线，取其中点，避开凹角、内院和多面之间的空隙。
    function interiorPoint(features) {
        let best = null, width = 0;
        for (const { geometry } of features) {
            const polygons = geometry.type === 'Polygon' ? [geometry.coordinates] : geometry.coordinates;
            for (const polygon of polygons) {
                const ys = polygon[0].map(p => p[1]);
                const low = Math.min(...ys), high = Math.max(...ys);
                for (const fraction of [0.5, 0.35, 0.65, 0.2, 0.8]) {
                    const y = low + (high - low) * fraction;
                    const xs = [];
                    for (const ring of polygon) {
                        for (let i = 1; i < ring.length; i++) {
                            const [x1, y1] = ring[i - 1], [x2, y2] = ring[i];
                            if ((y1 > y) !== (y2 > y)) xs.push(x1 + (y - y1) * (x2 - x1) / (y2 - y1));
                        }
                    }
                    xs.sort((a,b) => a-b);
                    for (let k = 1; k < xs.length; k += 2) {
                        if (xs[k] - xs[k-1] > width) {
                            width = xs[k] - xs[k-1];
                            best = L.latLng(y, (xs[k] + xs[k-1]) / 2);
                        }
                    }
                }
            }
        }
        return best;
    }

    function indexBuildings(geojson) {
        const groups = new Map();
        for (const feature of geojson.features || []) {
            const p = feature.properties || {};
            const name = String(p.Name || '').trim();
            if (!name) continue; // 过滤无名建筑

            if (!groups.has(name)) {
                groups.set(name, {
                    kind: 'building',
                    id: 'bld:' + name,
                    name,
                    features: [],
                    onlyIds: [],
                    address: String(p.address || '').trim(),
                    maxFloors: Number(p.BFR) || 0,
                    typeCode: p.Type,
                    nameSource: p.name_source || ''
                });
            }
            const g = groups.get(name);
            g.features.push(feature);
            if (p.Only_ID) g.onlyIds.push(p.Only_ID);
            if (!g.address && p.address) g.address = String(p.address).trim();
            if ((Number(p.BFR) || 0) > g.maxFloors) g.maxFloors = Number(p.BFR);
            if (!g.nameSource && p.name_source) g.nameSource = p.name_source;
        }

        _buildings = Array.from(groups.values()).map(g => {
            const layer = L.geoJSON({ type: 'FeatureCollection', features: g.features });
            const bounds = layer.getBounds();
            const center = interiorPoint(g.features) || bounds.getCenter();
            return {
                ...g,
                faceCount: g.features.length,
                bounds,
                center,
                searchKey: (g.name + ' ' + g.address).toLowerCase(),
                typeLabel: TYPE_LABELS[g.typeCode] || '校园建筑'
            };
        }).sort((a, b) => a.name.localeCompare(b.name, 'zh-CN'));
        refreshResults();
    }

    function indexPlaceNames(geojson) {
        _placeNames = (geojson.features || [])
            .map((feature, idx) => {
                const p = feature.properties || {};
                const name = String(p.name || '').trim();
                if (!name) return null;
                const [lng, lat] = feature.geometry.coordinates;
                return {
                    kind: 'place',
                    id: 'ann:' + (p.ID || idx),
                    name,
                    enName: String(p.ENname || '').trim(),
                    typeCode: p.Type,
                    disLevel: p.dis_level,
                    center: L.latLng(lat, lng),
                    searchKey: (name + ' ' + String(p.ENname || '')).toLowerCase(),
                    typeLabel: '地名标注'
                };
            })
            .filter(Boolean)
            .sort((a, b) => (a.disLevel || 99) - (b.disLevel || 99));
        refreshResults();
    }

    function indexFacilities(facilities) {
        facilityStatus = '';
        _facilities = (facilities || []).map(f => {
            const catLabel = typeof getCategoryName === 'function' ? getCategoryName(f.category) : f.category;
            return {
                kind: 'facility',
                id: 'fac:' + f.id,
                rawId: f.id,
                name: String(f.name || '').trim(),
                category: f.category,
                catLabel,
                source: f.source || '',
                isMock: Boolean(f.is_mock),
                center: L.latLng(Number(f.latitude), Number(f.longitude)),
                searchKey: (String(f.name || '') + ' ' + catLabel + ' ' + f.id).toLowerCase(),
                typeLabel: '公共设施 · ' + catLabel
            };
        });
        refreshResults();
    }

    /**
     * 预留高德 POI 搜索扩展接口：
     * 接入时需注意将高德返回的 GCJ-02 坐标转换为 WGS84 再注入地图。
     */
    function registerExternalProvider(name, searchFn) {
        _externalProviders.push({ name, search: searchFn });
    }

    async function searchAmapPOI(keyword) {
        const provider = _externalProviders.find(p => p.name === 'amap');
        if (!provider) return [];
        return provider.search(keyword);
    }

    function matchScore(item, kw) {
        const n = item.name.toLowerCase();
        if (n === kw) return 0;
        if (n.startsWith(kw)) return 1;
        if (n.includes(kw)) return 2;
        if (item.searchKey.includes(kw)) return 3;
        const terms = kw.split(/\s+/);
        if (terms.length > 1 && terms.every(term => item.searchKey.includes(term))) return 4;
        return 99;
    }

    function filterList(list, kw) {
        if (!kw) return list.slice(0, 8);
        return list
            .map(item => ({ item, score: matchScore(item, kw) }))
            .filter(x => x.score < 99)
            .sort((a, b) => a.score - b.score || a.item.name.localeCompare(b.item.name, 'zh-CN'))
            .map(x => x.item);
    }

    function combinedBuildingResults() {
        const buildings = new Map(_buildings.map(item => [item.name.toLowerCase(), {...item}]));
        const otherPlaces = [];
        for (const item of _placeNames) {
            const building = buildings.get(item.name.toLowerCase());
            if (building) {
                // 同名标注由建筑面定位，保留地名及英文关键词用于检索。
                building.searchKey += ' ' + item.searchKey;
            } else {
                otherPlaces.push(item);
            }
        }
        return [...buildings.values(), ...otherPlaces].sort((a,b) => a.name.localeCompare(b.name, 'zh-CN'));
    }

    function renderResults() {
        const kw = (_els.input.value || '').trim().toLowerCase();
        _els.clearBtn.classList.toggle('visible', kw.length > 0);
        const resultsEl = _els.results;
        resultsEl.replaceChildren();

        if (!kw && !_els.box.contains(document.activeElement)) {
            _els.box.classList.remove('has-results');
            return;
        }

        const groups = [];
        if (_activeTab === 'all' || _activeTab === 'building') {
            const combined = combinedBuildingResults();
            const matched = kw ? filterList(combined, kw) : combined;
            if (matched.length) groups.push({ title: `校园建筑及地点（${matched.length}）`, badge: 'building', badgeText: '建筑', items: matched });
        }
        if (_activeTab === 'all' || _activeTab === 'facility') {
            const matched = filterList(_facilities, kw);
            if (matched.length) groups.push({ title: `公共设施（${matched.length}）`, badge: 'facility', badgeText: '设施', items: matched });
        }

        if (!groups.length) {
            const empty = document.createElement('div');
            empty.className = 'search-empty';
            empty.textContent = _activeTab === 'facility' && facilityStatus ? facilityStatus : kw
                ? '未找到匹配地点（可尝试简称如“汇文”“听山”“致理”）'
                : '输入关键词搜索建筑或设施';
            resultsEl.appendChild(empty);
        } else {
            for (const g of groups) {
                const title = document.createElement('div');
                title.className = 'search-result-group-title';
                title.textContent = g.title;
                resultsEl.appendChild(title);

                for (const item of g.items) {
                    const row = document.createElement('div');
                    row.className = 'search-result-item';
                    row.tabIndex = 0;
                    row.setAttribute('role','button');
                    row.addEventListener('keydown', e => {
                        if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); row.click(); }
                    });

                    const main = document.createElement('div');
                    main.className = 'search-result-main';
                    const nameEl = document.createElement('div');
                    nameEl.className = 'search-result-name';
                    nameEl.textContent = item.name;
                    const metaEl = document.createElement('div');
                    metaEl.className = 'search-result-meta';
                    if (item.kind === 'building') {
                        metaEl.textContent = item.faceCount > 1
                            ? `${item.typeLabel} · 已聚合 ${item.faceCount} 个面`
                            : (item.address || item.typeLabel);
                    } else if (item.kind === 'place') {
                        metaEl.textContent = item.enName || '校园地点';
                    } else {
                        metaEl.textContent = `${item.catLabel} · #${item.rawId}`;
                    }
                    main.append(nameEl, metaEl);

                    const badge = document.createElement('span');
                    badge.className = 'search-badge ' + g.badge;
                    badge.textContent = g.badgeText;

                    row.append(main, badge);
                    row.addEventListener('click', () => {
                        _els.input.value = item.name;
                        _els.clearBtn.classList.add('visible');
                        focusResult(item);
                        _els.box.classList.remove('has-results');
                    });
                    resultsEl.appendChild(row);
                }
            }
        }

        _els.box.classList.add('has-results');
    }

    function showInfoCard(item) {
        const card = _els.infoCard;
        if (!card) return;
        _currentFocusedItem = item;
        const rows = [];
        rows.push(['类型', item.typeLabel]);
        if (item.kind === 'building') {
            if (item.address) rows.push(['地址', item.address]);
            if (item.faceCount > 1) rows.push(['聚合面数', item.faceCount + ' 个同名面']);
            if (item.nameSource) {
                rows.push(['名称来源', item.nameSource === 'manual_verify_2026' ? '2026人工核查补全' : '校园地名标注']);
            }
        } else if (item.kind === 'place') {
            if (item.enName) rows.push(['英文名', item.enName]);
        } else if (item.kind === 'facility') {
            rows.push(['编号', '#' + item.rawId]);
            if (item.source) rows.push(['来源', item.source]);
        }
        rows.push(['定位坐标', `${item.center.lat.toFixed(6)}, ${item.center.lng.toFixed(6)}`]);

        _els.ficTitle.textContent = item.name;
        _els.ficBody.innerHTML = rows.map(
            ([k, v]) => `<div class="fic-row"><span class="fic-label">${escapeHtml(k)}：</span><span>${escapeHtml(v)}</span></div>`
        ).join('');
        card.classList.add('visible');
    }

    function focusResult(item) {
        if (!_map || !_highlightGroup) return;
        window.SZUMap.Tools.cancelMeasure();
        _map.closePopup();
        _highlightGroup.clearLayers();

        if (item.kind === 'building') {
            L.geoJSON({ type: 'FeatureCollection', features: item.features }, {
                pane: 'searchHighlightPane',
                interactive: false,
                style: {
                    color: '#ea580c',
                    weight: 3,
                    fillColor: '#fb923c',
                    fillOpacity: 0.35
                }
            }).addTo(_highlightGroup);
            _map.fitBounds(item.bounds, { padding: [70, 70], maxZoom: 19 });
        } else {
            L.circleMarker(item.center, {
                pane: 'searchHighlightPane',
                radius: 13,
                color: '#ea580c',
                weight: 3,
                fillColor: '#fb923c',
                fillOpacity: 0.35,
                interactive: false
            }).addTo(_highlightGroup);
            _map.setView(item.center, Math.max(_map.getZoom(), 18));
        }
        showInfoCard(item);
        if (typeof window.SZUMap.previewSearchTarget === 'function') {
            window.SZUMap.previewSearchTarget(item.name);
        }
        if (_map.getSize().x < 530) {
            _map.stop();
            _map.setView(item.center, Math.max(_map.getZoom(), 18), {animate:false});
            _map.panBy([0, Math.round(_els.infoCard.offsetHeight / 2) - 28], {animate:false});
        }
    }

    function clearHighlight() {
        if (_highlightGroup) _highlightGroup.clearLayers();
        if (_els.infoCard) _els.infoCard.classList.remove('visible');
        _currentFocusedItem = null;
        if (typeof window.SZUMap.clearSearchTargetPreview === 'function') {
            window.SZUMap.clearSearchTargetPreview();
        }
    }

    function init(map, els) {
        _map = map;
        _els = els;

        if (!_map.getPane('searchHighlightPane')) {
            _map.createPane('searchHighlightPane').style.zIndex = 560;
            _map.getPane('searchHighlightPane').style.pointerEvents = 'none';
        }
        _highlightGroup = L.layerGroup().addTo(_map);

        _els.input.addEventListener('input', () => { clearHighlight(); renderResults(); });
        _els.input.addEventListener('click', renderResults);
        _els.box.addEventListener('keydown', e => {
            if (e.isComposing) return;
            const rows = Array.from(_els.results.querySelectorAll('.search-result-item'));
            if (e.key === 'Escape') _els.box.classList.remove('has-results');
            if (rows.length && ['ArrowDown','ArrowUp'].includes(e.key)) {
                e.preventDefault();
                const idx = rows.indexOf(document.activeElement);
                rows[e.key === 'ArrowDown' ? (idx+1)%rows.length : idx <= 0 ? rows.length-1 : idx-1].focus();
            }
        });
        _els.input.addEventListener('focus', renderResults);
        _els.input.addEventListener('keydown', e => {
            if (e.key === 'Escape') {
                _els.box.classList.remove('has-results');
                _els.input.blur();
            } else if (e.key === 'Enter' && !e.isComposing) {
                const first = _els.results.querySelector('.search-result-item');
                if (first) first.click();
            }
        });

        _els.clearBtn.addEventListener('click', () => {
            _els.input.value = '';
            clearHighlight();
            _els.box.classList.remove('has-results');
            _els.input.blur();
            _els.clearBtn.classList.remove('visible');
        });

        _els.tabs.forEach(tab => {
            tab.setAttribute('aria-pressed', String(tab.dataset.kind === _activeTab));
            tab.addEventListener('click', () => {
                _els.tabs.forEach(t => {
                    t.classList.toggle('active', t === tab);
                    t.setAttribute('aria-pressed', String(t === tab));
                });
                _activeTab = tab.dataset.kind;
                renderResults();
            });
        });

        _els.ficClose.addEventListener('click', clearHighlight);
        _els.ficClearBtn.addEventListener('click', () => _els.clearBtn.click());
        _els.ficReportBtn.addEventListener('click', () => {
            if (!_currentFocusedItem) return;
            if (typeof window.SZUMap.openReportAt === 'function') {
                window.SZUMap.openReportAt(_currentFocusedItem.center, _currentFocusedItem.name);
            }
        });

        document.addEventListener('click', e => {
            if (!_els.box.contains(e.target)) {
                _els.box.classList.remove('has-results');
            }
        });
    }

    window.SZUMap.Search = {
        init,
        indexBuildings,
        indexPlaceNames,
        indexFacilities,
        facilityUnavailable,
        focusResult,
        getFocusedItem: () => _currentFocusedItem,
        clearHighlight,
        registerExternalProvider,
        searchAmapPOI
    };
})();
