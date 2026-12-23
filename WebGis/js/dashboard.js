const statusText = document.getElementById('work-status');
const taskList = document.getElementById('work-tasks');
const processingList = document.getElementById('work-processing-tasks');
const urgentList = document.getElementById('work-urgent-list');
const refreshWork = document.getElementById('work-refresh');
const workSort = document.getElementById('work-sort');
const waitingSort = document.getElementById('waiting-sort');
const processingSort = document.getElementById('processing-sort');
let activeIssues = [];
let workerCounts = new Map();
let workLoadVersion = 0;

// 维修员只查看分配给本人的任务；管理员负责维修调度。
function renderWorkMetrics(issues = null) {
    const admin = isCampusAdmin();
    document.querySelector('.workbench-heading h1').textContent = admin ? '后勤工作台' : '维修工作台';
    document.getElementById('work-map-link').textContent = admin ? '巡检地图' : '维修地图';
    document.getElementById('work-map-description').textContent = admin ? '搜索地点、登记问题 →' : '定位任务、规划维修路线 →';
    const definitions = admin ? [
        {key:'unassigned', label:'待派单', query:'?status=unassigned', matches:i=>i.status==='unassigned'},
        {key:'pending', label:'待维修', query:'?status=pending', matches:i=>i.status==='pending'},
        {key:'processing', label:'维修中', query:'?status=processing', matches:i=>i.status==='processing'},
        {key:'urgent', label:'紧急未完成', query:'?status=active&priority=urgent', matches:i=>i.status!=='resolved' && i.priority==='urgent'}
    ] : [
        {key:'waiting', label:'待维修', query:'?status=waiting', matches:i=>i.status==='pending'},
        {key:'processing', label:'维修中', query:'?status=processing', matches:i=>i.status==='processing'}
    ];
    const grid = document.getElementById('work-metrics');
    grid.classList.toggle('worker-metrics', !admin);
    document.querySelector('.work-grid').classList.toggle('worker-board', !admin);
    grid.replaceChildren();
    for (const {key,label,query,matches} of definitions) {
        const link=document.createElement('a'), name=document.createElement('span'), number=document.createElement('strong');
        link.href=admin ? 'issues.html'+query : key === 'waiting' ? '#work-tasks' : '#work-processing-tasks';
        link.dataset.metric=key;
        if (key==='urgent') link.classList.add('urgent-metric');
        number.id='work-'+key;
        name.textContent=label;
        number.textContent=issues===null ? '—' : String(issues.filter(matches).length);
        link.append(name,number);grid.append(link);
    }
    document.getElementById('task-heading').textContent=admin?'待派单工单':'我的待办任务';
    document.getElementById('work-all-link').textContent=admin?'查看全部待派单工单 →':'查看我的任务 →';
    document.getElementById('work-all-link').href=admin?'issues.html?status=unassigned':'issues.html';
    document.getElementById('work-urgent-heading').textContent=admin?'紧急事项':'紧急维修';
    document.getElementById('work-urgent-description').textContent=admin?'尚未完成的紧急工单':'尚未完成的紧急任务';
    const quick = document.getElementById('work-quick-issues');
    const quickDescription = document.createElement('span');
    quick.href=admin?'issues.html?status=unassigned':'issues.html';
    quickDescription.textContent=admin?'分配维修负责人 →':'查看维修任务 →';
    quick.replaceChildren(admin?'待派单工单':'我的任务',quickDescription);
}

function workStatusLabel(issue) {
    return displayStatusName(issue.status);
}

renderWorkMetrics();

function sortWorkTasks(issues, order) {
    const sorted = [...issues];
    if (order === 'newest') {
        sorted.sort((a,b) => new Date(b.created_at) - new Date(a.created_at) || b.id - a.id);
    } else if (order === 'oldest') {
        sorted.sort((a,b) => new Date(a.created_at) - new Date(b.created_at) || a.id - b.id);
    } else {
        sorted.sort(taskOrder);
    }
    return sorted;
}
function renderWaitingTasks() {
    renderTasks(taskList, sortWorkTasks(activeIssues.filter(issue => issue.status === 'pending'), waitingSort.value), 12);
}
function renderProcessingTasks() {
    renderTasks(processingList, sortWorkTasks(activeIssues.filter(issue => issue.status === 'processing'), processingSort.value), 12);
}
function renderWorkTasks() {
    if (isCampusAdmin()) {
        renderTasks(taskList, sortWorkTasks(activeIssues.filter(issue => issue.status === 'unassigned'), workSort.value), 12);
        processingList.replaceChildren();
    } else {
        renderWaitingTasks();
        renderProcessingTasks();
    }
}
workSort.addEventListener('change', renderWorkTasks);
waitingSort.addEventListener('change', renderWaitingTasks);
processingSort.addEventListener('change', renderProcessingTasks);
document.getElementById('work-date').textContent = new Intl.DateTimeFormat('zh-CN', {
    dateStyle:'full', timeZone:'Asia/Shanghai'
}).format(new Date());
function waitingTime(issue) {
    const minutes = Math.max(0, Math.floor((Date.now() - new Date(issue.created_at)) / 60000));
    if (!Number.isFinite(minutes)) return '';
    return minutes >= 1440 ? Math.floor(minutes/1440) + '天前上报' :
        minutes >= 60 ? Math.floor(minutes/60) + '小时' + minutes%60 + '分钟前上报' : minutes + '分钟前上报';
}

function workerTasksLink(workerId, status = '') {
    const query = new URLSearchParams({worker_id:String(workerId)});
    if (status) query.set('status', status);
    return 'issues.html?' + query;
}

function renderWorkerLoad(issues) {
    workerCounts = new Map(workers.map(worker => [worker.id, {pending:0, processing:0, resolved:0}]));
    for (const issue of issues) {
        const counts = workerCounts.get(issue.assignee_id);
        if (counts && issue.status in counts) counts[issue.status]++;
    }
    const body = document.getElementById('worker-load-rows');
    body.replaceChildren();
    document.getElementById('worker-load-empty').hidden = workers.length > 0;
    for (const worker of workers) {
        const row = document.createElement('tr');
        row.dataset.workerId = worker.id;
        const name = document.createElement('a');
        name.href = workerTasksLink(worker.id);
        name.textContent = worker.username;
        row.insertCell().append(name);
        for (const status of ['pending','processing','resolved']) {
            const link = document.createElement('a');
            link.href = workerTasksLink(worker.id, status);
            link.dataset.status = status;
            link.textContent = String(workerCounts.get(worker.id)[status]);
            link.setAttribute('aria-label', `${worker.username} ${displayStatusName(status)} ${link.textContent} 条`);
            row.insertCell().append(link);
        }
        body.append(row);
    }
}

function renderQuickDispatch(issue) {
    const controls = document.createElement('div');
    controls.className = 'quick-dispatch';
    controls.dataset.issueId = issue.id;
    const select = document.createElement('select');
    select.setAttribute('aria-label', '选择维修员：' + issue.title);
    select.append(new Option(workers.length ? '选择维修员' : '暂无维修员', ''));
    for (const worker of workers) {
        const counts = workerCounts.get(worker.id);
        select.add(new Option(`${worker.username}（未完成 ${counts.pending + counts.processing}）`, String(worker.id)));
    }
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'dispatch-button';
    button.textContent = '派单';
    button.disabled = true;
    select.disabled = !workers.length;
    select.addEventListener('change', () => { button.disabled = !select.value; });
    const result = document.createElement('span');
    result.className = 'dispatch-result';
    result.setAttribute('role', 'status');
    button.addEventListener('click', async () => {
        if (!select.value || button.disabled) return;
        const workerId = Number(select.value);
        button.disabled = select.disabled = true;
        result.textContent = '正在派单…';
        try {
            const response = await fetch(API + '/api/issues/' + issue.id, {
                method:'PATCH', headers:{'Content-Type':'application/json'},
                body:JSON.stringify({assignee_id:workerId, expected_status:'unassigned'})
            });
            if (response.status === 401) {
                campusAuth.promptLogin(result, '请重新登录后派单。');
                return;
            }
            if (!response.ok) {
                const data = await response.json();
                throw Error(typeof data.detail === 'string' ? data.detail : '派单失败，请重试。');
            }
            localStorage.setItem('campus-issues-updated', String(Date.now()));
            await loadWork();
        } catch (error) {
            result.textContent = error.message;
        } finally {
            select.disabled = false;
            button.disabled = !select.value;
        }
    });
    controls.append(select, button, result);
    return controls;
}
function renderTasks(container, items, limit) {
    container.replaceChildren();
    if (!items.length) { const p = document.createElement('p'); p.className='work-empty'; p.textContent='暂无待办事项'; container.append(p); return; }
    for (const issue of items.slice(0,limit)) {
        const row = document.createElement('article'); row.className='work-task';
        const info=document.createElement('div'), headline=document.createElement('div'), title=document.createElement('button'), meta=document.createElement('span'), time=document.createElement('small');
        info.className='work-task-info'; headline.className='work-task-headline'; meta.className='work-task-location';
        title.type='button'; title.className='work-task-title'; title.textContent=issue.title;
        title.addEventListener('click', () => openDetails(issue));
        meta.textContent=issueLocation(issue);
        title.title=issue.title; meta.title=meta.textContent;
        const assignee = isCampusAdmin() ? (issue.assignee || (issue.status !== 'unassigned' ? '负责人待补录' : '')) : '';
        const quickDispatch = isCampusAdmin() && container === taskList && issue.status === 'unassigned';
        const showStatus = (isCampusAdmin() && !quickDispatch) || container === urgentList;
        time.textContent=['#'+issue.id, showStatus ? workStatusLabel(issue) : '', quickDispatch ? getIssueCategoryLabel(issue) : '', quickDispatch ? (issue.source === 'student' ? '师生上报' : '巡检登记') : '', assignee, waitingTime(issue)].filter(Boolean).join(' · ');
        headline.append(title,meta); info.append(headline,time);
        if (quickDispatch) info.append(renderQuickDispatch(issue));
        const actions=document.createElement('div'); actions.className='task-actions';
        const map=document.createElement('a'); map.href='index.html?issue='+encodeURIComponent(issue.id); map.textContent='定位';
        actions.append(priorityBadge(issue),map);
        row.append(info,actions); container.append(row);
    }
}
async function loadWork() {
    const version = ++workLoadVersion;
    refreshWork.disabled=true;
    statusText.hidden=false; statusText.textContent='正在读取工单…';
    try {
        const res=await fetch(API+'/api/issues',{cache:'no-store'});
        if (version !== workLoadVersion) return;
        if (res.status===401) {
            activeIssues = [];
            taskList.replaceChildren(); processingList.replaceChildren(); urgentList.replaceChildren();
            campusAuth.promptLogin(statusText,'请登录查看您的工作任务。');
            renderWorkMetrics(); return;
        }
        if (!res.ok) throw Error('工单加载失败，请刷新重试。');
        const issues=await res.json();
        await loadIssueWorkers();
        if (version !== workLoadVersion) return;
        const active=issues.filter(i=>i.status!=='resolved');
        activeIssues=active;
        const urgent=active.filter(i=>i.priority==='urgent').sort(taskOrder);
        renderWorkMetrics(issues);
        if (isCampusAdmin()) renderWorkerLoad(issues);
        statusText.hidden=true;
        renderWorkTasks();
        renderTasks(urgentList, urgent, 5);
    } catch (err) {
        if (version === workLoadVersion) statusText.textContent=err.message+' 请确认后端已启动。';
    } finally {if (version === workLoadVersion) refreshWork.disabled=false;}
}
refreshWork.onclick=loadWork;
window.addEventListener('campus-issue-changed', loadWork);
window.addEventListener('storage', e=>{if(e.key==='campus-issues-updated') loadWork();});
window.addEventListener('pageshow', e=>{if(e.persisted) loadWork();});
loadWork();
