(function () {
    'use strict';
    const map = window.SZUMap.map;
    const panel = document.createElement('details');
    panel.id = 'navigation-panel';
    panel.className = 'nav-panel';
    panel.innerHTML = `
        <summary>步行导航与地点搜索</summary>
        <p class="nav-hint">坐标顺序为纬度、经度（WGS84，与上方报修位置一致）。</p>
        <p id="route-destination" class="nav-dest" hidden></p>
        <label class="nav-field" for="route-start">起点（纬度, 经度）
            <input id="route-start" placeholder="22.532500,113.930100">
        </label>
        <div class="nav-row">
            <button id="route-current" type="button" class="nav-btn">使用当前位置</button>
            <button id="route-oneclick" type="button" class="nav-btn primary">从我的位置出发</button>
        </div>
        <label class="nav-field" for="route-end">终点（纬度, 经度）
            <input id="route-end" placeholder="22.533000,113.931000">
        </label>
        <div class="nav-row">
            <button id="route-selected" type="button" class="nav-btn">使用地图选点</button>
            <button id="route-plan" type="button" class="nav-btn primary">规划步行路线</button>
            <button id="route-clear" type="button" class="nav-btn">清除路线</button>
        </div>
        <div class="nav-divider">在线地点搜索（需登录）</div>
        <label class="nav-field" for="route-query">高德地点
            <input id="route-query" maxlength="80" placeholder="例如：深圳大学汇文楼">
        </label>
        <button id="route-search" type="button" class="nav-btn">在线搜索</button>
        <div id="route-results" class="nav-results"></div>
        <p id="route-status" class="nav-status" role="status"></p>
    `;
    document.querySelector('.sidebar').append(panel);

    const byId = selector => panel.querySelector(selector);
    const start = byId('#route-start'), end = byId('#route-end'), status = byId('#route-status');
    const dest = byId('#route-destination'), results = byId('#route-results');
    let route = L.layerGroup().addTo(map), sequence = 0, pending = null;

    const formatLatLng = (lat, lng) => Number(lat).toFixed(6) + ',' + Number(lng).toFixed(6);
    const parseLatLng = (value, label = '坐标') => {
        if (!String(value || '').trim()) {
            throw Error('请先填写' + label + '：框内灰色数字只是格式示例，需手动输入坐标，或在地图上选点后填入');
        }
        const parts = String(value).trim().split(/[,，\s]+/).filter(Boolean);
        if (parts.length !== 2) throw Error(label + '格式应为「纬度, 经度」，例如 22.532500,113.930100');
        const lat = Number(parts[0]), lng = Number(parts[1]);
        if (!Number.isFinite(lat) || !Number.isFinite(lng) || lat < -90 || lat > 90 || lng < -180 || lng > 180) {
            throw Error(label + '范围有误：纬度 -90~90，经度 -180~180');
        }
        return [lng, lat];
    };

    panel.addEventListener('toggle', () => {
        if (panel.open) panel.scrollIntoView({ block: 'nearest' });
    });

    window.SZUMap.Navigation = {
        toIssue(issue) {
            end.value = formatLatLng(issue.latitude, issue.longitude);
            dest.textContent = `终点：工单 #${issue.id}${issue.title ? ' · ' + issue.title : ''}`;
            dest.hidden = false;
            panel.open = true;
            panel.scrollIntoView({ block: 'center' });
            status.textContent = '可点击「从我的位置出发」一键规划，或修改起点后点击「规划步行路线」。';
        }
    };

    byId('#route-selected').onclick = () => {
        const p = window.SZUMap.selectedNavigationPoint;
        if (!p) { status.textContent = '请先在地图上点击选点'; return; }
        end.value = formatLatLng(p.lat, p.lng);
        status.textContent = '已把地图选点设为终点';
    };
    map.on('click', e => {
        // 量测过程中点击用于落点，不更新步行导航终点。
        if (window.SZUMap.Tools && window.SZUMap.Tools.isMeasuring()) return;
        window.SZUMap.selectedNavigationPoint = e.latlng;
    });

    function locateStart() {
        return new Promise((resolve, reject) => {
            if (!navigator.geolocation) { reject(Error('浏览器不支持定位，请手动输入起点')); return; }
            status.textContent = '正在获取当前位置…';
            navigator.geolocation.getCurrentPosition(
                p => {
                    start.value = formatLatLng(p.coords.latitude, p.coords.longitude);
                    resolve();
                },
                () => reject(Error('定位失败或未授权，请手动输入起点')),
                { timeout: 10000, maximumAge: 60000 }
            );
        });
    }

    byId('#route-current').onclick = async () => {
        try {
            await locateStart();
            status.textContent = '已取得起点，请核对位置后规划';
        } catch (error) { status.textContent = error.message; }
    };

    async function planRoute() {
        const version = ++sequence; pending?.abort(); pending = new AbortController();
        try {
            const a = parseLatLng(start.value), b = parseLatLng(end.value);
            status.textContent = '正在规划…';
            const params = new URLSearchParams({
                origin_lng: a[0], origin_lat: a[1], destination_lng: b[0], destination_lat: b[1]
            });
            const r = await fetch(API + '/api/navigation/walking?' + params, { signal: pending.signal });
            const data = await r.json();
            if (r.status === 401) {
                if (window.campusAuth) window.campusAuth.openLogin();
                throw Error('请先登录后再规划步行路线');
            }
            if (!r.ok) throw Error(typeof data.detail === 'string' ? data.detail : '路线请求失败');
            if (version !== sequence) return;
            route.clearLayers();
            const line = L.polyline(data.coordinates.map(p => [p[1], p[0]]), { color: '#2563eb', weight: 5 }).addTo(route);
            L.marker([a[1], a[0]]).bindTooltip('起点').addTo(route);
            L.marker([b[1], b[0]]).bindTooltip('终点').addTo(route);
            map.fitBounds(line.getBounds(), { padding: [40, 40] });
            status.textContent = `约 ${Math.round(data.distance_m)} 米，${Math.ceil(data.duration_seconds / 60)} 分钟。${data.note || ''}`;
        } catch (e) {
            if (version === sequence) status.textContent = e.name === 'AbortError' ? '规划已取消' : e.message;
        }
    }

    byId('#route-plan').onclick = planRoute;
    byId('#route-oneclick').onclick = async () => {
        try {
            await locateStart();
            await planRoute();
        } catch (error) { status.textContent = error.message; }
    };
    byId('#route-clear').onclick = () => {
        sequence++; pending?.abort(); route.clearLayers();
        dest.hidden = true;
        status.textContent = '路线已清除';
    };
    byId('#route-search').onclick = async () => {
        results.replaceChildren();
        const query = byId('#route-query').value.trim();
        if (!query) { status.textContent = '请输入地点名称'; return; }
        status.textContent = '正在搜索…';
        try {
            const r = await fetch(API + '/api/navigation/places?' + new URLSearchParams({ keywords: query }));
            const data = await r.json();
            if (r.status === 401) {
                if (window.campusAuth) window.campusAuth.openLogin();
                throw Error('请先登录后使用在线地点搜索');
            }
            if (!r.ok) throw Error(typeof data.detail === 'string' ? data.detail : '在线搜索失败');
            for (const item of data.items) {
                const b = document.createElement('button');
                b.type = 'button';
                b.className = 'nav-result-btn';
                b.textContent = item.name;
                b.onclick = () => {
                    end.value = formatLatLng(item.coordinates[1], item.coordinates[0]);
                    dest.textContent = '终点：' + item.name;
                    dest.hidden = false;
                    map.setView([item.coordinates[1], item.coordinates[0]], 18);
                    status.textContent = '已把「' + item.name + '」设为导航终点';
                };
                results.append(b);
            }
            status.textContent = data.items.length ? '点击结果设为导航终点' : '没有匹配地点';
        } catch (e) {
            status.textContent = e.message + '；顶部本地建筑搜索仍可使用。';
        }
    };

    const issueId = new URLSearchParams(location.search).get('issue');
    if (issueId && /^\d+$/.test(issueId)) {
        fetch(API + '/api/issues/' + issueId)
            .then(r => r.ok ? r.json() : null)
            .then(i => { if (i) window.SZUMap.Navigation.toIssue(i); })
            .catch(() => {});
    }
})();
