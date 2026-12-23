(function () {
    'use strict';

    window.SZUMap = window.SZUMap || {};

    const GROUPS = [
        { key: 'basemap',  title: '底图风格',     collapsed: false, isBasemap: true },
        { key: 'business', title: '巡检业务', collapsed: false, hasGroupCheck: true },
        { key: 'advanced', title: '校园基础要素', collapsed: true, hasGroupCheck: true },
        { key: 'details', title: '附属设施', collapsed: true, hasGroupCheck: true },
        { key: 'analysis', title: '分区与查重', collapsed: false, hasGroupCheck: true }
    ];

    let _map = null;
    let _panelEl = null;
    let _legendEl = null;
    let _groupBodies = {};
    let _groupChecks = {};
    const groupDefaults = {};
    let _registered = [];
    let _baseLayers = {};
    let _activeBaseKey = 'vector';

    function createBasemapDefs() {
        return [
            {
                key: 'vector',
                label: '纯矢量',
                layer: null
            },
            {
                key: 'standard',
                label: 'OSM',
                layer: L.tileLayer(
                    'https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png',
                    {
                        attribution: '&copy; OpenStreetMap contributors',
                        maxNativeZoom: 19,
                        maxZoom: 20
                    }
                )
            },
            {
                key: 'satellite',
                label: '卫星',
                layer: L.tileLayer(
                    'https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}',
                    {
                        attribution: 'Tiles &copy; Esri &mdash; Source: Esri, Maxar, Earthstar Geographics',
                        maxNativeZoom: 18,
                        maxZoom: 20
                    }
                )
            }
        ];
    }

    function switchBasemap(key) {
        if (!_map) return;
        Object.entries(_baseLayers).forEach(([k, tile]) => {
            if (tile && _map.hasLayer(tile)) {
                _map.removeLayer(tile);
            }
            if (k === key && tile) {
                tile.addTo(_map);
                if (typeof tile.bringToBack === 'function') tile.bringToBack();
            }
        });
        _activeBaseKey = key;
        const msg = document.getElementById('tile-message');
        if (msg) msg.hidden = true;
        const mapEl = document.getElementById('map');
        if (mapEl) mapEl.classList.toggle('pure-vector-bg', key === 'vector');
        if (_panelEl) {
            _panelEl.querySelectorAll('.basemap-pill').forEach(btn => {
                btn.classList.toggle('active', btn.dataset.basemap === key);
            });
        }
    }

    function applyOpacity(entry, opacity) {
        entry.opacity = opacity;
        const { cfg, layer } = entry;
        if (cfg.pane && cfg.pane !== "campusDetails" && _map.getPane(cfg.pane)) {
            _map.getPane(cfg.pane).style.opacity = String(opacity);
            return;
        }
        if (typeof layer.setStyle === 'function') {
            layer.setStyle(() => {
                const baseFill = cfg.fill !== undefined ? cfg.fill : 0.6;
                return {
                    opacity,
                    fillOpacity: baseFill > 0 ? baseFill * opacity : 0
                };
            });
            return;
        }
        if (typeof layer.eachLayer === 'function') {
            layer.eachLayer(child => {
                if (typeof child.setOpacity === 'function') {
                    child.setOpacity(opacity);
                } else if (typeof child.setStyle === 'function') {
                    const baseFill = child.options && child.options._baseFill !== undefined
                        ? child.options._baseFill
                        : (child.options && child.options.fillOpacity !== undefined ? child.options.fillOpacity : 0.8);
                    if (child.options && child.options._baseFill === undefined) {
                        child.options._baseFill = baseFill;
                    }
                    child.setStyle({ opacity, fillOpacity: baseFill * opacity });
                }
            });
        }
    }

    function syncGroupCheck(groupKey) {
        const gCheck = _groupChecks[groupKey];
        if (!gCheck) return;
        const items = _registered.filter(item => item.groupKey === groupKey);
        if (!items.length) {
            gCheck.checked = false;
            gCheck.indeterminate = false;
            return;
        }
        const checkedCount = items.filter(item => item.checkbox.checked).length;
        gCheck.checked = checkedCount === items.length;
        gCheck.indeterminate = checkedCount > 0 && checkedCount < items.length;
    }

    function updateLegend() {
        if (!_legendEl) return;
        _legendEl.replaceChildren();
        const visible = _registered.filter(item => _map.hasLayer(item.layer) && (item.cfg.pane !== 'bufferPane' || item.layer.getLayers().length));
        if (!visible.length) {
            const empty = document.createElement('span');
            empty.className = 'legend-empty';
            empty.textContent = '当前无可显示图例';
            _legendEl.appendChild(empty);
            return;
        }
        for (const item of visible) {
            const { cfg } = item;
            if (cfg.file === 'funct_area.geojson') {
                const zones = [
                    { label: '教学科研区', color: '#4584bb' },
                    { label: '学生宿舍区', color: '#bb8153' },
                    { label: '体育运动区', color: '#48896d' }
                ];
                for (const z of zones) {
                    const el = document.createElement('span');
                    el.className = 'legend-item';
                    el.innerHTML = `<i class="layer-swatch" style="background:${z.color};opacity:.6;border-color:${z.color}"></i><span>${z.label}</span>`;
                    _legendEl.appendChild(el);
                }
                continue;
            }
            const el = document.createElement('span');
            el.className = 'legend-item';
            const sw = document.createElement('i');
            sw.className = 'layer-swatch';
            if (cfg.legendShape === 'line' || (cfg.fill === 0 && cfg.line)) {
                sw.classList.add('line');
                sw.style.background = cfg.line || cfg.color || '#64748b';
            } else if (cfg.legendShape === 'circle') {
                sw.classList.add('circle');
                sw.style.background = cfg.fillColor || cfg.color || '#61cfc2';
                sw.style.borderColor = cfg.color || '#165b66';
            } else if (cfg.file === 'detail_area.geojson') {
                sw.style.background = 'transparent';
                sw.style.borderColor = cfg.color || '#984FC1';
                sw.style.borderWidth = '2px';
            } else if (cfg.file === 'ann_point.geojson') {
                sw.classList.add('circle');
                sw.style.background = '#344d54';
            } else {
                sw.style.background = cfg.color || '#cbd5e1';
            }
            const label = document.createElement('span');
            label.textContent = cfg.name;
            el.append(sw, label);
            _legendEl.appendChild(el);
        }
    }

    function init(map, panelEl, legendEl) {
        _map = map;
        _panelEl = panelEl;
        _legendEl = legendEl;
        _panelEl.replaceChildren();
        _panelEl.className = 'layer-groups';

        const basemaps = createBasemapDefs();

        for (const g of GROUPS) {
            const box = document.createElement('div');
            box.className = 'layer-group' + (g.collapsed ? ' collapsed' : '');
            box.dataset.groupKey = g.key;

            const header = document.createElement('div');
            header.className = 'layer-group-header';

            const arrow = document.createElement('span');
            arrow.className = 'layer-group-toggle';
            arrow.textContent = '▾';

            const title = document.createElement('span');
            title.textContent = g.title;

            header.append(arrow, title);

            if (g.hasGroupCheck) {
                const gCheck = document.createElement('input');
                gCheck.type = 'checkbox';
                gCheck.className = 'layer-group-check';
                gCheck.title = '显示/隐藏' + g.title;
                gCheck.addEventListener('click', e => e.stopPropagation());
                gCheck.addEventListener('change', () => {
                    const checked = gCheck.checked;
                    groupDefaults[g.key] = checked;
                    _registered
                        .filter(item => item.groupKey === g.key)
                        .forEach(item => {
                            if (item.checkbox.checked !== checked) {
                                item.checkbox.checked = checked;
                                item.updateVisibility();
                            }
                        });
                });
                _groupChecks[g.key] = gCheck;
                header.appendChild(gCheck);
            }

            header.tabIndex = 0;
            header.setAttribute('aria-expanded', String(!g.collapsed));
            header.addEventListener('click', () => {
                header.setAttribute('aria-expanded', String(!box.classList.toggle('collapsed')));
            });
            header.addEventListener('keydown', e => {
                if (e.target === header && ['Enter', ' '].includes(e.key)) {
                    e.preventDefault();
                    header.click();
                }
            });

            const body = document.createElement('div');
            body.className = 'layer-group-body';
            _groupBodies[g.key] = body;

            if (g.isBasemap) {
                const pills = document.createElement('div');
                pills.className = 'basemap-pills';
                for (const bm of basemaps) {
                    _baseLayers[bm.key] = bm.layer;
                    const btn = document.createElement('button');
                    btn.type = 'button';
                    btn.className = 'basemap-pill' + (bm.key === _activeBaseKey ? ' active' : '');
                    btn.dataset.basemap = bm.key;
                    btn.textContent = bm.label;
                    btn.addEventListener('click', () => switchBasemap(bm.key));
                    pills.appendChild(btn);
                }
                const msg = document.createElement('small');
                msg.id = 'tile-message';
                msg.hidden = true;
                msg.textContent = '在线瓦片未能加载，可切回纯矢量底图。';
                for (const bm of basemaps) {
                    if (!bm.layer) continue;
                    bm.layer.on('tileerror', () => {
                        if (_activeBaseKey === bm.key) msg.hidden = false;
                    });
                    bm.layer.on('tileload', () => {
                        if (_activeBaseKey === bm.key) msg.hidden = true;
                    });
                }
                body.append(pills, msg);
            }

            box.append(header, body);
            _panelEl.appendChild(box);
        }

        switchBasemap(_activeBaseKey);
        _map.on('zoomend', updateLegend);
    }

    function registerLayer(groupKey, cfg, layer) {
        const mappedKey = _groupBodies[groupKey] ? groupKey : (groupKey === 'analysis' ? 'business' : 'advanced');
        const body = _groupBodies[mappedKey];
        if (!body) return;

        const row = document.createElement('div');
        row.className = 'layer-row';

        const top = document.createElement('label');
        top.className = 'layer-row-top';

        const checkbox = document.createElement('input');
        checkbox.type = 'checkbox';
        checkbox.checked = groupDefaults[mappedKey] ?? (cfg.enabled !== false);

        const swatch = document.createElement('i');
        swatch.className = 'layer-swatch';
        if (cfg.legendShape === 'line') {
            swatch.classList.add('line');
            swatch.style.background = cfg.line || cfg.color || '#64748b';
        } else if (cfg.legendShape === 'circle') {
            swatch.classList.add('circle');
            swatch.style.background = cfg.fillColor || cfg.color || '#61cfc2';
            swatch.style.borderColor = cfg.color || '#165b66';
        } else if (cfg.file === 'detail_area.geojson') {
            swatch.style.background = 'transparent';
            swatch.style.borderColor = cfg.color || '#984FC1';
            swatch.style.borderWidth = '2px';
        } else if (cfg.file === 'ann_point.geojson') {
            swatch.classList.add('circle');
            swatch.style.background = '#344d54';
        } else {
            swatch.style.background = cfg.color || '#cbd5e1';
        }

        const nameSpan = document.createElement('span');
        nameSpan.textContent = cfg.name;

        const zoomHint = document.createElement('small');
        zoomHint.className = 'layer-zoom-hint';

        top.append(checkbox, swatch, nameSpan, zoomHint);
        row.appendChild(top);

        const entry = {
            groupKey: mappedKey,
            cfg,
            layer,
            checkbox,
            opacity: cfg.defaultOpacity !== undefined ? cfg.defaultOpacity : 1,
            updateVisibility: null
        };

        if (cfg.opacityControl || (cfg.file && cfg.file !== 'ann_point.geojson')) {
            const opRow = document.createElement('div');
            opRow.className = 'layer-opacity-row';
            const opLabel = document.createElement('span');
            opLabel.textContent = '不透明度';
            const slider = document.createElement('input');
            slider.type = 'range';
            slider.setAttribute('aria-label', cfg.name + '不透明度');
            slider.min = '10';
            slider.max = '100';
            slider.step = '5';
            slider.value = String(Math.round(entry.opacity * 100));
            slider.className = 'layer-opacity-slider';
            const valEl = document.createElement('span');
            valEl.className = 'layer-opacity-val';
            valEl.textContent = slider.value + '%';
            slider.addEventListener('input', () => {
                const v = Number(slider.value) / 100;
                valEl.textContent = slider.value + '%';
                applyOpacity(entry, v);
            });
            opRow.append(opLabel, slider, valEl);
            row.appendChild(opRow);
        }

        function updateVisibility() {
            const zoomVisible = !cfg.minZoom || _map.getZoom() >= cfg.minZoom;
            const visible = checkbox.checked && zoomVisible;
            if (visible && !_map.hasLayer(layer)) layer.addTo(_map);
            if (!visible && _map.hasLayer(layer)) _map.removeLayer(layer);
            zoomHint.textContent = checkbox.checked && !zoomVisible
                ? '放大至 ' + cfg.minZoom + ' 级'
                : '';
            syncGroupCheck(mappedKey);
            updateLegend();
        }

        entry.updateVisibility = updateVisibility;
        checkbox.addEventListener('change', updateVisibility);
        if (cfg.minZoom) _map.on('zoomend', updateVisibility);

        const firstPlaceholder = body.querySelector('.layer-placeholder');
        if (firstPlaceholder) {
            body.insertBefore(row, firstPlaceholder);
        } else {
            body.appendChild(row);
        }

        if (entry.opacity !== 1) applyOpacity(entry, entry.opacity);
        _registered.push(entry);
        updateVisibility();
    }

    function addNotice(groupKey, text) {
        const mappedKey = _groupBodies[groupKey] ? groupKey : 'business';
        const body = _groupBodies[mappedKey] || _panelEl;
        if (!body) return;
        const p = document.createElement('div');
        p.style.cssText = 'font-size:12px;color:#b91c1c;padding:4px 6px;';
        p.textContent = text;
        body.appendChild(p);
    }

    window.SZUMap.Layers = {
        init,
        registerLayer,
        switchBasemap,
        updateLegend,
        addNotice
    };
})();
