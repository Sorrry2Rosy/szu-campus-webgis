const API = 'http://127.0.0.1:8000';
const CAMPUS_TOKEN_KEY = 'campus-token';
const CAMPUS_ACCOUNT_KEY = 'campus-account';

// 在支持的浏览器中优先保存本地会话，受限环境降级到会话存储。
function sessionStores() {
    const stores = [];
    for (const name of ['localStorage','sessionStorage']) {
        try {
            const store = window[name];
            if (store) stores.push(store);
        } catch { /* 浏览器可能禁用存储 */ }
    }
    return stores;
}

function readStoredSession(key) {
    for (const store of sessionStores()) {
        try {
            const value = store.getItem(key);
            if (value !== null) return value;
        } catch { /* 尝试下一种存储 */ }
    }
    return null;
}

function clearStoredSession() {
    for (const store of sessionStores()) {
        try {
            store.removeItem(CAMPUS_TOKEN_KEY);
            store.removeItem(CAMPUS_ACCOUNT_KEY);
        } catch { /* 禁用的存储无需清理 */ }
    }
}

function saveCampusSession(token, account) {
    clearStoredSession();
    for (const store of sessionStores()) {
        try {
            store.setItem(CAMPUS_TOKEN_KEY, token);
            store.setItem(CAMPUS_ACCOUNT_KEY, JSON.stringify(account));
            return;
        } catch {
            try {
                store.removeItem(CAMPUS_TOKEN_KEY);
                store.removeItem(CAMPUS_ACCOUNT_KEY);
            } catch { /* 尝试下一种存储 */ }
        }
    }
    throw Error('当前浏览器禁用了登录会话存储，请使用普通 Chrome 或 Edge 窗口打开平台。');
}

// 仅向本项目 API 添加会话令牌，外部底图和其他站点不会收到。
const originalFetch = window.fetch.bind(window);
window.fetch = function(input, options = {}) {
    const url = new URL(typeof input === 'string' ? input : input.url, location.href);
    if (url.origin === new URL(API).origin) {
        const headers = new Headers(input instanceof Request ? input.headers : undefined);
        new Headers(options.headers).forEach((value, key) => headers.set(key, value));
        const token = readStoredSession(CAMPUS_TOKEN_KEY);
        if (token) headers.set('Authorization', 'Bearer ' + token);
        options = {...options, headers};
    }
    return originalFetch(input, options);
};

try { window.campusAccount = JSON.parse(readStoredSession(CAMPUS_ACCOUNT_KEY) || 'null'); }
catch { window.campusAccount = null; clearCampusSession(); }
function isCampusAdmin() { return window.campusAccount?.role === 'admin'; }

function syncRoleVisibility() {
    document.querySelectorAll('[data-admin-only]').forEach(el => el.hidden = !isCampusAdmin());
    document.querySelectorAll('[data-inspector-only]').forEach(el => el.hidden = isCampusAdmin());
    document.querySelectorAll('.platform-header nav a[href="index.html"]').forEach(el => el.textContent = isCampusAdmin() ? '巡检地图' : '维修地图');
}
function displayStatusKey(status) {
    return !isCampusAdmin() && ['unassigned','pending'].includes(status) ? 'waiting' : status;
}
function displayStatusName(status) {
    const key = displayStatusKey(status);
    if (key === 'waiting') return '待维修';
    if (key === 'processing' && !isCampusAdmin()) return '维修中';
    return getStatusName(key);
}

let accountUI = null;

function clearCampusSession() {
    window.campusAccount = null;
    clearStoredSession();
}

function syncAccountBar() {
    syncRoleVisibility();
    if (!accountUI) return;
    const logged = Boolean(window.campusAccount);
    accountUI.label.textContent = logged
        ? `${window.campusAccount.username} · ${isCampusAdmin() ? '管理员' : '维修员'}`
        : '未登录';
    accountUI.button.textContent = logged ? '退出登录' : '登录 / 注册';
    accountUI.button.classList.toggle('is-logout', logged);
}

function buildAccountUI() {
    if (accountUI) return accountUI;
    const header = document.querySelector('.platform-header');
    const bar = document.createElement('div');
    bar.className = 'account-bar';
    const label = document.createElement('span');
    label.className = 'account-label';
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'account-action';
    const profile = document.createElement('a');
    profile.className = 'account-link';
    profile.href = 'profile.html';
    profile.textContent = '账号信息';
    bar.append(label, button, profile);
    if (header) {
        header.append(bar);
    } else {
        bar.classList.add('is-floating');
        document.body.append(bar);
    }

    const dialog = document.createElement('dialog');
    dialog.className = 'account-dialog';
    dialog.setAttribute('aria-label', '账户登录与注册');
    dialog.innerHTML = '<form><h2>后勤巡检账户</h2><p>维修员查看分配给自己的维修任务，管理员负责派单。</p><p><label>用户名 <input name="username" autocomplete="username" pattern="[a-zA-Z][a-zA-Z0-9_]{2,31}" minlength="3" maxlength="32" aria-describedby="account-username-help" required></label></p><p id="account-username-help" class="account-help">用户名：3–32 个字符，以英文字母开头，只能包含英文字母、数字和下划线；不区分大小写。例如 worker_01。</p><p><label>密码 <input name="password" type="password" autocomplete="current-password" minlength="8" maxlength="128" aria-describedby="account-password-help" required></label></p><p id="account-password-help" class="account-help">密码：8–128 个字符，区分大小写。</p><p role="status" class="account-status"></p><div class="account-actions"><button type="submit" name="mode" value="login" class="account-primary">登录</button> <button type="submit" name="mode" value="register">注册维修员账号</button> <button type="button" data-close>取消</button></div></form>';
    document.body.append(dialog);
    dialog.querySelector('[data-close]').onclick = () => dialog.close();

    button.onclick = async () => {
        if (!window.campusAccount) return openCampusLogin();
        try {
            const r = await fetch(API + '/api/auth/logout', {method:'POST'});
            if (!r.ok && r.status !== 401) throw Error('退出失败，请重试');
        } catch (error) { alert(error.message); return; }
        clearCampusSession();
        location.reload();
    };
    dialog.querySelector('form').onsubmit = async event => {
        event.preventDefault();
        const form = event.target, status = form.querySelector('[role=status]');
        const body = {username:form.elements.username.value,password:form.elements.password.value};
        const mode = event.submitter.value;
        status.textContent = '正在连接…';
        try {
            const response = await fetch(API + '/api/auth/' + mode, {method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body)});
            const data = await response.json();
            if (!response.ok) throw Error(typeof data.detail === 'string' ? data.detail : '请检查用户名和密码格式');
            form.elements.password.value = '';
            if (mode === 'register') { status.textContent = '注册成功，请点击登录。'; return; }
            saveCampusSession(data.access_token, data.account);
            if (document.getElementById("report-form") && !document.getElementById("report-form").hidden || new URLSearchParams(location.search).has("issue")) location.reload();
            else location.href = "dashboard.html";
        } catch (error) { status.textContent = error.message; }
    };

    accountUI = { bar, label, button, dialog, status: dialog.querySelector('[role=status]') };
    syncAccountBar();
    return accountUI;
}

function openCampusLogin() {
    const ui = buildAccountUI();
    if (!ui.dialog.open) ui.dialog.showModal();
}

// 未登录或会话过期时，在指定状态容器内给出明确说明和登录按钮。
function promptCampusLogin(container, message) {
    if (window.campusAccount) {
        clearCampusSession();
        syncAccountBar();
    }
    if (!container) return;
    container.replaceChildren();
    const text = document.createElement('span');
    text.textContent = (message || '请先登录后再继续操作。') + ' ';
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'account-inline-login';
    button.textContent = '立即登录';
    button.addEventListener('click', openCampusLogin);
    container.append(text, button);
    container.hidden = false;
}

window.campusAuth = {
    isLoggedIn: () => Boolean(window.campusAccount),
    openLogin: openCampusLogin,
    promptLogin: promptCampusLogin
};

document.addEventListener('DOMContentLoaded', () => {
    buildAccountUI();
    if (window.campusAccount) fetch(API + '/api/auth/me').then(async r => {
        if (r.status === 401) { clearCampusSession(); location.reload(); }
    }).catch(() => {});
});

// 其他标签页登录 / 退出后，本页同步刷新。
window.addEventListener('storage', event => {
    if (event.key === CAMPUS_ACCOUNT_KEY || event.key === CAMPUS_TOKEN_KEY) location.reload();
});

const CATEGORY_NAMES = {
    light: '路灯',
    road: '道路',
    facility: '公共设施',
    other: '其他类别',
    campus_lighting: '校园公共照明',
    campus_road: '道路及附属设施',
    public_facility: '公共服务设施',
    dorm_property: '宿舍设备与物业',
    water_electric: '水电及排水',
    campus_network: '校园网络服务',
    teaching_equipment: '教学多媒体设备'
};

const SERVICE_CATEGORY_KEYS = [
    'campus_lighting', 'campus_road', 'public_facility', 'dorm_property',
    'water_electric', 'campus_network', 'teaching_equipment', 'other'
];

function getCategoryName(category) {
    return CATEGORY_NAMES[category] || '其他类别';
}

// 新工单带 7 类 service_category；旧工单回退到粗分类 category。
function getIssueServiceKey(issue) {
    const sc = issue && issue.service_category;
    if (sc && sc !== 'facility' && sc !== 'light' && sc !== 'road' && sc !== 'other') {
        return SERVICE_CATEGORY_KEYS.includes(sc) ? sc : 'other';
    }
    if (sc === 'other') return 'other';
    if (issue && issue.category === 'light') return 'campus_lighting';
    if (issue && issue.category === 'road') return 'campus_road';
    if (issue && issue.category === 'facility') return 'public_facility';
    return 'other';
}

function getIssueCategoryLabel(issue) {
    return getCategoryName(getIssueServiceKey(issue));
}

function getStatusName(status) {
    if (status === 'waiting') return '等待维修';
    if (status === 'unassigned') return '待分配';

    if (status === 'pending') {
        return '待处理';
    }

    if (status === 'processing') {
        return '处理中';
    }

    if (status === 'resolved') {
        return '已完成';
    }

    return '未知状态';
}

const PRIORITIES = {urgent:'紧急', high:'较急', normal:'一般'};
async function compressIssuePhoto(file) {
    if (file.size > 20*1024*1024) throw Error('请选择 20 MB 以内的照片');
    const bitmap = await createImageBitmap(file);
    const scale = Math.min(1, 1600 / Math.max(bitmap.width, bitmap.height));
    const canvas = document.createElement('canvas');
    canvas.width = Math.max(1, Math.round(bitmap.width * scale));
    canvas.height = Math.max(1, Math.round(bitmap.height * scale));
    const ctx = canvas.getContext('2d');
    ctx.fillStyle = '#fff'; ctx.fillRect(0,0,canvas.width,canvas.height);
    ctx.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
    bitmap.close();
    let url = canvas.toDataURL('image/jpeg', 0.76);
    if (url.length > 1398104) url = canvas.toDataURL('image/jpeg', 0.45);
    if (!url.startsWith('data:image/jpeg;base64,') || url.length > 1398104) throw Error('照片压缩后仍过大，请换一张');
    return url.split(',')[1];
}
const PRIORITY_RANK = {urgent:0, high:1, normal:2};
function issueLocation(issue) {
    const ctx = issue.location_context || issue.recommendation?.location;
    const building = ctx?.nearest_building;
    const location = issue.location_description || '';
    if (building?.name && location.includes(building.name)) return location;
    const nearby = building && Number(building.distance_m) <= 80 ? building.name + (building.distance_m > 0 ? '附近' : '') : '';
    return [...new Set([location, nearby].filter(Boolean))].join(' · ') || '位置未填写';
}
function taskOrder(a,b) {
    return (PRIORITY_RANK[a.priority] ?? 2) - (PRIORITY_RANK[b.priority] ?? 2)
        || new Date(a.created_at) - new Date(b.created_at) || a.id - b.id;
}
function priorityBadge(issue) {
    const badge = document.createElement('span');
    const level = issue.priority in PRIORITIES ? issue.priority : 'normal';
    badge.className = 'priority-badge';
    badge.dataset.priority = level;
    badge.textContent = PRIORITIES[level];
    return badge;
}
