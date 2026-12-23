document.body.insertAdjacentHTML('beforeend', `<dialog id="details" aria-labelledby="detail-title">
        <form method="dialog"><button aria-label="关闭详情" class="quiet">关闭</button></form>
        <p id="detail-id"></p><h2 id="detail-title"></h2>
        <dl id="detail-fields"></dl>
        <section id="issue-photo-section" hidden><h3>现场照片</h3><img id="detail-photo" alt="工单现场照片"><p id="detail-photo-status" role="status"></p></section>
        <fieldset id="edit-fields">
            <div id="dispatch-fields">
                <label for="edit-assignee">维修员账号</label>
                <select id="edit-assignee" disabled><option value="">未分配</option></select>
                <label for="edit-priority">紧急程度</label>
                <select id="edit-priority"><option value="normal">一般</option><option value="high">较急</option><option value="urgent">紧急</option></select>
            </div>
            <label for="edit-description">问题描述</label>
            <textarea id="edit-description" maxlength="2000" rows="3"></textarea>
            <div id="repair-result-fields" hidden>
                <label for="edit-note">维修结果 / 处理说明</label>
                <textarea id="edit-note" maxlength="2000" rows="2"></textarea>
            </div>
            <section id="completion-photo-section" hidden><h3>完工照片</h3><img id="completion-photo" alt="维修完成照片"><p id="completion-photo-status" role="status"></p></section>
            <label id="completion-upload-label" hidden>上传完工照片（可选）<input id="completion-upload" type="file" accept="image/*"></label>
            <div class="edit-actions">
                <button class="quiet" id="save-issue">保存修改</button>
                <button class="primary-action" id="advance-issue"></button>
                <button class="quiet danger-action" id="delete-issue">删除工单</button>
            </div>
        </fieldset>
        <p id="edit-result" role="status"></p>
        <a id="detail-map">地图定位</a>
    </dialog>`);

const editAssignee = document.getElementById('edit-assignee');
const editPriority = document.getElementById('edit-priority');
const ownId = window.campusAccount?.id;
const completionUpload = document.getElementById('completion-upload');
let workers = [];

let photoUrl = null, completionUrl = null, photoRequest = 0;
function releaseDetailPhoto() {
    photoRequest++;
    if (photoUrl) URL.revokeObjectURL(photoUrl);
    photoUrl = null;
    if (completionUrl) URL.revokeObjectURL(completionUrl);
    completionUrl = null;
    document.getElementById('completion-photo').removeAttribute('src');
    document.getElementById('detail-photo').removeAttribute('src');
}
detailsCleanup();
function detailsCleanup() {
    document.getElementById('details').addEventListener('close', releaseDetailPhoto);
}
async function displayPhoto(issue) {
    releaseDetailPhoto();
    const version = photoRequest;
    const section = document.getElementById('issue-photo-section');
    const status = document.getElementById('detail-photo-status');
    section.hidden = !issue.has_photo;
    const completionSection = document.getElementById('completion-photo-section');
    completionSection.hidden = !issue.has_completion_photo;
    const completionStatus = document.getElementById('completion-photo-status');
    if (issue.has_completion_photo) {
        completionStatus.textContent = '正在加载照片…';
        fetch(API + '/api/issues/' + issue.id + '/completion-photo').then(async response => {
            if (!response.ok) throw Error('完工照片加载失败');
            const blob = await response.blob();
            if (version !== photoRequest) return;
            completionUrl = URL.createObjectURL(blob);
            document.getElementById('completion-photo').src = completionUrl;
            completionStatus.textContent = '';
        }).catch(error => { if (version === photoRequest) completionStatus.textContent = error.message; });
    }
    if (!issue.has_photo) return;
    status.textContent = '正在加载照片…';
    try {
        const response = await fetch(API + '/api/issues/' + issue.id + '/photo');
        if (!response.ok) throw Error('照片加载失败，请重新打开工单。');
        const blob = await response.blob();
        if (version !== photoRequest) return;
        photoUrl = URL.createObjectURL(blob);
        document.getElementById('detail-photo').src = photoUrl;
        status.textContent = '';
    } catch (err) { if (version === photoRequest) status.textContent = err.message; }
}

const details = document.getElementById('details');
const dateFormat = new Intl.DateTimeFormat('zh-CN', {
    year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit',
    timeZone: 'Asia/Shanghai', hourCycle: 'h23'
});

function formatTime(value) {
    if (!value) return '—';
    const date = new Date(value);
    return Number.isNaN(date.getTime()) ? '—' : dateFormat.format(date);
}

function mapLink(issue) {
    return 'index.html?issue=' + encodeURIComponent(issue.id) + (!isCampusAdmin() && issue.assignee_id !== ownId ? '&scope=reported' : '');
}


let activeIssue = null;
const editFields = document.getElementById('edit-fields');
const editDescription = document.getElementById('edit-description');
const editNote = document.getElementById('edit-note');
const editResult = document.getElementById('edit-result');
const advanceButton = document.getElementById('advance-issue');
const deleteButton = document.getElementById('delete-issue');

function openDetails(issue) {
    activeIssue = issue;
    editDescription.value = issue.description;
    editNote.value = issue.note || '';
    editAssignee.replaceChildren(new Option('未分配', ''), ...workers.map(worker => new Option(worker.username, String(worker.id))));
    if (issue.assignee_id && !workers.some(worker => worker.id === issue.assignee_id)) {
        editAssignee.add(new Option(issue.assignee || '原维修员', String(issue.assignee_id)));
    }
    editAssignee.value = issue.assignee_id == null ? '' : String(issue.assignee_id);
    editAssignee.disabled = !isCampusAdmin() || (['processing','resolved'].includes(issue.status) && issue.assignee_id != null);
    editPriority.value = issue.priority || 'normal';
    document.getElementById('dispatch-fields').hidden = !isCampusAdmin();
    displayPhoto(issue);
    editResult.textContent = '';
    const assignedToMe = !isCampusAdmin() && issue.assignee_id === ownId;
    const canWork = assignedToMe && ['pending','processing'].includes(issue.status);
    const canEditReport = issue.owner_id === ownId && ['unassigned','pending'].includes(issue.status);
    advanceButton.hidden = isCampusAdmin() ? issue.status !== 'unassigned' : !canWork;
    advanceButton.textContent = ({unassigned:'确认分配', pending:'开始维修', processing:'提交完工'})[issue.status] || '已完成';
    deleteButton.hidden = !isCampusAdmin() || !issue.is_mock;
    const showRepairResult = ['processing','resolved'].includes(issue.status);
    document.getElementById('repair-result-fields').hidden = !showRepairResult;
    const canEditResult = showRepairResult && (isCampusAdmin() || canWork);
    editNote.readOnly = !canEditResult;
    editDescription.readOnly = !isCampusAdmin() && !canEditReport;
    completionUpload.value = '';
    document.getElementById('completion-upload-label').hidden = !(canWork && issue.status === 'processing');
    document.getElementById('save-issue').hidden = !isCampusAdmin() && !canEditResult && !canEditReport;
    document.getElementById('detail-id').textContent = '工单 #' + issue.id;
    document.getElementById('detail-title').textContent = issue.title;
    const fields = document.getElementById('detail-fields');
    fields.replaceChildren();
    const info = [
        ['问题类别', getIssueCategoryLabel(issue)], ['处理状态', displayStatusName(issue.status)],
        ['上报时间', formatTime(issue.created_at)], ['问题来源', issue.source === 'student' ? '师生上报' : '巡检登记'],
        ...(issue.source === 'student' ? [['报修人联系方式', issue.reporter_contact || '未填写']] : []),
        ['紧急程度', PRIORITIES[issue.priority] || '一般'],
        ...(isCampusAdmin() ? [['维修负责人', issue.assignee || (issue.status === 'unassigned' ? '未分配' : '负责人待补录')]] : []),
        ['空间位置', issueLocation(issue)]
    ];
    for (const [label, value] of info) {
        const term = document.createElement('dt');
        const description = document.createElement('dd');
        term.textContent = label + '：';
        description.textContent = value || '—';
        fields.append(term, description);
    }
    const detailMap = document.getElementById('detail-map');
    detailMap.href = mapLink(issue);
    detailMap.hidden = !isCampusAdmin() && !['pending','processing'].includes(issue.status);
    if (!details.open) details.showModal();
}


// 保存描述和处理说明，也可以把工单推进到下一个状态。
async function changeIssue(action) {
    if (!activeIssue || editFields.disabled) return;
    const issue = activeIssue;
    const deleting = action === 'delete';
    if (deleting && (!issue.is_mock || !confirm('确定删除工单 #' + issue.id + '？'))) return;
    const changes = {};
    if (!deleting) {
        const description = editDescription.value.trim();
        if (!description) {
            editResult.textContent = '问题描述不能为空。';
            return;
        }
        if (description !== issue.description) changes.description = description;
        if (!editNote.readOnly && editNote.value.trim() !== issue.note) changes.note = editNote.value.trim();
        if (isCampusAdmin()) {
            const selectedWorker = editAssignee.value ? Number(editAssignee.value) : null;
            if (!editAssignee.disabled && selectedWorker !== issue.assignee_id) changes.assignee_id = selectedWorker;
            if (editPriority.value !== (issue.priority || 'normal')) changes.priority = editPriority.value;
        }
        if (action === 'advance') {
            if (isCampusAdmin() && !editAssignee.value) {
                editResult.textContent = '请先选择维修员账号。';
                editAssignee.focus();
                return;
            }
            const next = {unassigned:'pending', pending:'processing', processing:'resolved'};
            if (next[issue.status]) changes.status = next[issue.status];
            if (changes.status === 'resolved' && !editNote.value.trim()) {
                editResult.textContent = '请填写维修结果。';
                editNote.focus();
                return;
            }
        }
        if (!Object.keys(changes).length) {
            editResult.textContent = '没有需要保存的修改。';
            return;
        }
    }

    editFields.disabled = true;
    editResult.textContent = '正在保存…';
    try {
        let options = { method: 'DELETE' };
        if (!deleting) {
            if (changes.status === 'resolved' && completionUpload.files[0]) {
                changes.completion_photo_jpeg = await compressIssuePhoto(completionUpload.files[0]);
            }
            options = { method: 'PATCH', headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify(changes) };
        }
        const response = await fetch(API + '/api/issues/' + issue.id, options);
        if (response.status === 401) {
            if (window.campusAuth) window.campusAuth.promptLogin(editResult, '登录已过期，请重新登录后再操作。');
            else editResult.textContent = '请先登录后再操作。';
            return;
        }
        if (!response.ok) {
            if ([403, 409, 422].includes(response.status)) {
                const data = await response.json();
                throw new Error(typeof data.detail === 'string' ? data.detail : '状态已经变化，请刷新工单。');
            }
            throw new Error('操作失败，请刷新列表核对工单后重试。');
        }
        let updated = null;
        if (deleting) {
            if (activeIssue === issue && details.open) details.close();
        } else {
            updated = await response.json();
            if (activeIssue === issue && details.open) {
                openDetails(updated);
                editResult.textContent = '已保存';
            }
        }
        window.dispatchEvent(new CustomEvent('campus-issue-changed', {detail:{id:issue.id, issue:updated}}));
        localStorage.setItem('campus-issues-updated', String(Date.now()));
    } catch (error) {
        editResult.textContent = error.message;
    } finally {
        editFields.disabled = false;
    }
}
document.getElementById('save-issue').addEventListener('click', function () { changeIssue('save'); });
advanceButton.addEventListener('click', function () { changeIssue('advance'); });
deleteButton.addEventListener('click', function () { changeIssue('delete'); });


async function loadIssueWorkers() {
    if (!isCampusAdmin()) return;
    const response = await fetch(API + '/api/workers', {cache:'no-store'});
    if (!response.ok) throw Error('维修员名单加载失败');
    workers = await response.json();
}
