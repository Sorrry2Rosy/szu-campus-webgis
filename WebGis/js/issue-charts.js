// 工单列表筛选后，把同一批记录交给四张图。
let chartIssues = [];
const trendRange = document.getElementById('trend-range');

// 每个容器只创建一次图表。刷新数据时更新已有图表。
function drawChart(id, option, description) {
    const panel = document.getElementById(id);
    panel.setAttribute('aria-label', description);
    if (!window.echarts) {
        panel.textContent = description;
        return;
    }
    let chart = echarts.getInstanceByDom(panel);
    if (!chart) {
        panel.textContent = '';
        chart = echarts.init(panel, null, { renderer: 'svg' });
        window.addEventListener('resize', function () {
            chart.resize();
        });
    }
    chart.setOption(option, true);
}

// 饼图和环形图都用名称、数量来画。内半径为 0 就是饼图。
function drawDistribution(id, title, items, colors, innerRadius) {
    const legends = [];
    let total = 0;
    for (let i = 0; i < items.length; i++) {
        legends.push(items[i].name + '  ' + items[i].value + ' 单');
        total += items[i].value;
    }
    drawChart(id, {
        color: colors,
        title: { show: total === 0, text: '暂无工单', left: 'center', top: 'middle',
            textStyle: { fontSize: 14, color: '#64748b' } },
        tooltip: { trigger: 'item', confine: true, formatter: '{b}：{c} 单（{d}%）' },
        legend: { show: total > 0, orient: 'vertical', right: '4%', top: 'middle',
            icon: 'circle', itemWidth: 10, itemHeight: 10, selectedMode: false,
            formatter: function (name) {
                for (let i = 0; i < items.length; i++) {
                    if (items[i].name === name) return legends[i];
                }
                return name;
            }
        },
        series: [{ type: 'pie', radius: [innerRadius, '72%'], center: ['28%', '50%'],
            stillShowZeroSum: false, label: { show: false }, data: items }]
    }, title + '，' + legends.join('，'));
}

function updateDashboard(issues) {
    chartIssues = issues;
    let unassigned = 0;
    let pending = 0;
    let processing = 0;
    let resolved = 0;
    const categoryCounts = {};
    for (const key of SERVICE_CATEGORY_KEYS) categoryCounts[key] = 0;

    // 第一步：每读到一条工单，就给对应的状态和 7 类服务分类加 1。
    for (let i = 0; i < issues.length; i++) {
        const issue = issues[i];
        if (issue.status === 'unassigned') unassigned++;
        else if (issue.status === 'pending') pending++;
        else if (issue.status === 'processing') processing++;
        else if (issue.status === 'resolved') resolved++;
        categoryCounts[getIssueServiceKey(issue)]++;
    }
    document.getElementById('summary-total').textContent = issues.length;
    document.getElementById('summary-unassigned').textContent = unassigned;
    document.getElementById('summary-pending').textContent = isCampusAdmin() ? pending : unassigned + pending;
    document.getElementById('summary-processing').textContent = processing;
    document.getElementById('summary-resolved').textContent = resolved;

    if (!isCampusAdmin()) return;

    // 第二步：把 7 类服务分类数量交给饼图和柱状图，和报修页类别保持一致。
    const categoryColors = ['#2873b4','#e29a39','#329a81','#8b6cc1','#c25b6e','#3d9bb5','#b08a3e','#93a1b2'];
    const categories = SERVICE_CATEGORY_KEYS
        .map(key => ({ key, name: getCategoryName(key), value: categoryCounts[key] }))
        .filter(item => item.value > 0);
    if (!categories.length) categories.push({ key: 'other', name: '暂无工单', value: 0 });
    const statuses = [
        { name: '待分配', value: unassigned }, { name: '待处理', value: pending }, { name: '处理中', value: processing },
        { name: '已完成', value: resolved }
    ];
    drawDistribution('status-chart', '工单状态分布', statuses, ['#ca654e','#2873b4','#d9a238','#39866a'], '47%');
    drawDistribution('category-chart', '工单类别分布', categories, categoryColors, 0);

    const names = [];
    const amounts = [];
    const description = [];
    for (let i = 0; i < categories.length; i++) {
        names.push(categories[i].name);
        amounts.push(categories[i].value);
        description.push(categories[i].name + ' ' + categories[i].value + ' 单');
    }
    drawChart('comparison-chart', {
        tooltip: { trigger: 'axis', confine: true },
        grid: { left: 36, right: 15, top: 25, bottom: 44 },
        xAxis: { type: 'category', data: names, axisLabel: { interval: 0, fontSize: 10, rotate: 24 } },
        yAxis: { type: 'value', minInterval: 1 },
        series: [{ type: 'bar', color: '#2873b4', barMaxWidth: 42, data: amounts,
            label: { show: true, position: 'top' } }]
    }, '各类别工单数量，' + description.join('，'));
    updateTrend();
}

// 第三步：按北京时间取上报日期。先填满每天的 0，再逐单累加。
const dayFormat = new Intl.DateTimeFormat('sv-SE', {
    timeZone: 'Asia/Shanghai', year: 'numeric', month: '2-digit', day: '2-digit'
});
function updateTrend() {
    const days = Number(trendRange.value);
    const today = new Date();
    const dates = [];
    const labels = [];
    const amounts = [];
    const oneDay = 24 * 60 * 60 * 1000;
    for (let i = days - 1; i >= 0; i--) {
        const day = dayFormat.format(new Date(today.getTime() - i * oneDay));
        dates.push(day);
        labels.push(day.slice(5));
        amounts.push(0);
    }
    for (let i = 0; i < chartIssues.length; i++) {
        if (!chartIssues[i].created_at) continue;
        const time = new Date(chartIssues[i].created_at);
        if (Number.isNaN(time.getTime())) continue;
        const index = dates.indexOf(dayFormat.format(time));
        if (index >= 0) amounts[index]++;
    }
    const description = [];
    for (let i = 0; i < dates.length; i++) {
        description.push(labels[i] + ' ' + amounts[i] + ' 单');
    }
    drawChart('trend-chart', {
        grid: { left: 36, right: 24, top: 20, bottom: 32 },
        tooltip: { trigger: 'axis', confine: true },
        xAxis: { type: 'category', data: labels, boundaryGap: false },
        yAxis: { type: 'value', minInterval: 1 },
        series: [{ name: '上报工单', type: 'line', data: amounts, color: '#2873b4',
            areaStyle: { color: '#e6f1fa' } }]
    }, '近 ' + days + ' 天上报趋势，' + description.join('，'));
}
trendRange.addEventListener('change', function () {
    if (loaded) updateTrend();
});
