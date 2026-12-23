// 将已有教学样本导出为前后端共用 JSON，保留原始时间与模拟标记。
const fs=require('node:fs');
const vm=require('node:vm');
const path=require('node:path');
const sandbox={window:{}};
vm.runInNewContext(fs.readFileSync(path.join(__dirname,'js/analysis-demo-data.js'),'utf8'),sandbox);
const rows=sandbox.window.SZUAnalysisDemoData.getDemoIssues();
const output=path.join(__dirname,'data/demo_issues.json');
const existing=fs.existsSync(output) ? JSON.parse(fs.readFileSync(output,'utf8')) : [];
const descriptions=new Map(existing.map(row=>[row.title,row.description]));
for (const row of rows) {
    row.description=descriptions.get(row.title) || `${row.location_desc}发现${row.title}，请现场检查处理。`;
}
fs.writeFileSync(output,JSON.stringify(rows,null,2)+'\n');
console.log(`导出 ${rows.length} 条原有教学样本`);
