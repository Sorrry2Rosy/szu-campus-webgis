const searchInput = document.getElementById('search');
const categorySelect = document.getElementById('category');
const statusSelect = document.getElementById('status');
const prioritySelect = document.getElementById('priority');
const assignmentSelect = document.getElementById('assignment');
const workerFilter = document.getElementById('worker-filter');
const initial = new URLSearchParams(location.search);
const reportedScope = !isCampusAdmin() && initial.get('scope') === 'reported';
if (!isCampusAdmin()) {
    if (['pending','unassigned'].includes(initial.get('status'))) initial.set('status','waiting');
    initial.delete('assignment');
    initial.delete('worker_id');
}
document.getElementById('ledger-heading').textContent = isCampusAdmin() ? '工单管理' : reportedScope ? '我的上报' : '我的维修任务';
document.getElementById('summary-total-label').textContent=isCampusAdmin()?'工单总数':reportedScope?'我的上报':'我的任务';
document.getElementById('summary-pending-label').textContent=isCampusAdmin()?'待处理':'待维修';
document.getElementById('summary-processing-label').textContent=displayStatusName('processing');
document.getElementById('ledger-processing-option').textContent=displayStatusName('processing');
document.querySelector('.summary-strip').classList.toggle('personal-summary',!isCampusAdmin());
for (const [name, el] of [['status',statusSelect],['priority',prioritySelect],['assignment',assignmentSelect]]) {
    if ([...el.options].some(option => option.value === initial.get(name))) el.value = initial.get(name);
}
const rows = document.getElementById('rows');
const count = document.getElementById('count');
const message = document.getElementById('message');
const refresh = document.getElementById('refresh');
let allIssues = [];
let loaded = false;
let requestedId = new URLSearchParams(window.location.search).get('issue');

function issueRow(issue) {
    const row = document.createElement('tr');
    row.insertCell().textContent = '#' + issue.id;
    const title = document.createElement('button');
    title.type = 'button';
    title.className = 'title-link';
    title.textContent = issue.title;
    title.addEventListener('click', () => openDetails(issue));
    row.insertCell().append(title);
    row.insertCell().textContent = getIssueCategoryLabel(issue);
    row.insertCell().textContent = issueLocation(issue);
    row.insertCell().append(priorityBadge(issue));
    row.insertCell().textContent = issue.assignee || (issue.status === 'unassigned' ? '未分配' : '负责人待补录');
    if (issue.has_photo) title.append(' · 有照片');
    const badge = document.createElement('span');
    badge.className = 'badge';
    badge.dataset.status = displayStatusKey(issue.status);
    badge.textContent = displayStatusName(issue.status);
    row.insertCell().append(badge);
    row.insertCell().textContent = formatTime(issue.created_at);
    const link = document.createElement('a');
    link.href = mapLink(issue);
    link.textContent = '地图定位';
    link.setAttribute('aria-label', '地图定位：' + issue.title);
    const locationCell = row.insertCell();
    if (isCampusAdmin() || ['pending','processing'].includes(issue.status)) locationCell.append(link);
    else locationCell.textContent = '—';
    const labels = ["编号","工单标题","类别","位置","紧急程度","维修负责人","状态","上报时间","操作"];
    [...row.cells].forEach((cell,i) => cell.dataset.label = labels[i]);
    return row;
}

function renderList() {
    if (!loaded) return;
    const query = searchInput.value.trim().toLowerCase();
    const filtered = allIssues.filter(issue => {
        const category = getIssueServiceKey(issue);
        const searchable = ['#' + issue.id, issue.title, issue.description, issueLocation(issue), issue.assignee || ''].join(' ').toLowerCase();
        return (!categorySelect.value || categorySelect.value === category)
            && (!statusSelect.value ||
                (statusSelect.value === 'active' ? issue.status !== 'resolved' :
                 statusSelect.value === 'waiting' ? ['unassigned','pending'].includes(issue.status) :
                 statusSelect.value === issue.status))
            && (!prioritySelect.value || prioritySelect.value === (issue.priority || 'normal'))
            && (!assignmentSelect.value || (assignmentSelect.value === 'assigned') === Boolean(issue.assignee_id))
            && (!workerFilter.value || String(issue.assignee_id) === workerFilter.value)
            && searchable.includes(query);
    });
    filtered.sort((a,b) => new Date(b.created_at) - new Date(a.created_at) || b.id - a.id);
    updateDashboard(filtered);
    const fragment = document.createDocumentFragment();
    filtered.forEach(issue => fragment.append(issueRow(issue)));
    rows.replaceChildren(fragment);
    count.textContent = filtered.length + ' / ' + allIssues.length + ' 条';
    message.hidden = filtered.length > 0;
    message.textContent = allIssues.length ? '没有符合当前条件的工单。' : '暂无工单。';
}

function showLoginRequired(notice) {
    loaded = false;
    allIssues = [];
    rows.replaceChildren();
    count.textContent = '';
    const panels = document.querySelectorAll('.chart');
    for (let i = 0; i < panels.length; i++) {
        panels[i].textContent = '请先登录后查看工单';
    }
    for (const id of ['summary-total', 'summary-unassigned', 'summary-pending', 'summary-processing', 'summary-resolved']) {
        const el = document.getElementById(id);
        if (el) el.textContent = '—';
    }
    if (window.campusAuth) window.campusAuth.promptLogin(message, notice);
    else {
        message.textContent = notice;
        message.hidden = false;
    }
}

async function loadList() {
    if (refresh.disabled) return;
    refresh.disabled = true;
    refresh.textContent = '正在刷新…';
    try {
        const response = await fetch(API + '/api/issues' + (reportedScope ? '?scope=reported' : ''), { cache: 'no-store' });
        if (response.status === 401) {
            showLoginRequired(window.campusAccount
                ? '登录已过期，请重新登录后查看巡检工单。'
                : '请使用后勤巡检账号登录后查看工单。');
            return;
        }
        if (!response.ok) throw new Error('HTTP ' + response.status);
        const records = await response.json();
        if (!Array.isArray(records)) throw new Error('工单数据格式错误');
        allIssues = records;
        await loadIssueWorkers();
        if (isCampusAdmin()) {
            const selected = loaded ? workerFilter.value : initial.get('worker_id') || '';
            workerFilter.replaceChildren(new Option('全部维修员', ''), ...workers.map(worker => new Option(worker.username, String(worker.id))));
            if ([...workerFilter.options].some(option => option.value === selected)) workerFilter.value = selected;
        }
        loaded = true;
        renderList();
        if (requestedId) {
            let issue = allIssues.find(item => String(item.id) === requestedId);
            if (!issue && /^\d+$/.test(requestedId)) {
                const detailResponse = await fetch(API + '/api/issues/' + requestedId);
                if (detailResponse.ok) issue = await detailResponse.json();
            }
            requestedId = null;
            if (issue) openDetails(issue);
            else {
                message.textContent = '这条工单已不存在。';
                message.hidden = false;
            }
        }
    } catch (error) {
        if (!loaded) {
            const panels = document.querySelectorAll('.chart');
            for (let i = 0; i < panels.length; i++) {
                panels[i].textContent = '工单数据加载失败';
            }
        }
        message.hidden = false;
        message.textContent = loaded ? '刷新失败，当前显示上次加载的工单。' : '工单加载失败，请确认后端已启动，再点击「刷新列表」。';
    } finally {
        refresh.disabled = false;
        refresh.textContent = '刷新列表';
    }
}

window.addEventListener('campus-issue-changed', ({detail}) => {
    if (detail.issue) {
        const index = allIssues.findIndex(item => item.id === detail.id);
        if (index >= 0) allIssues[index] = detail.issue;
    } else {
        allIssues = allIssues.filter(item => item.id !== detail.id);
    }
    renderList();
});
searchInput.addEventListener('input', renderList);
categorySelect.addEventListener('change', renderList);
statusSelect.addEventListener('change', renderList);
prioritySelect.addEventListener('change', renderList);
assignmentSelect.addEventListener('change', renderList);
workerFilter.addEventListener('change', renderList);
const filtersForm = document.getElementById('filters');
filtersForm.addEventListener('submit', event => event.preventDefault());
filtersForm.addEventListener('reset', () => setTimeout(renderList, 0));
refresh.addEventListener('click', loadList);
window.addEventListener('pageshow', event => { if (event.persisted) loadList(); });
loadList();

document.querySelector('.statistics-fold').addEventListener('toggle', event => {
    if (event.target.open) {
        document.querySelectorAll('.chart').forEach(el => {
            const chart = window.echarts?.getInstanceByDom(el);
            if (chart) chart.resize();
        });
    }
});
