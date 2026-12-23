(async function(){
    const status=document.getElementById('profile-status');
    try{
        const response=await fetch(API+'/api/auth/me');
        if(response.status===401){
            if(window.campusAuth)window.campusAuth.promptLogin(status,'请先登录后查看个人信息。');
            else status.textContent='请先登录后查看个人信息。';
            return;
        }
        if(!response.ok)throw Error('账户服务暂不可用');
        const account=await response.json();
        for(const [label,value] of [['用户名',account.username],['角色',account.role==='admin'?'管理员':'维修员'],['注册时间',new Date(account.created_at).toLocaleString('zh-CN')]]){
            const dt=document.createElement('dt'),dd=document.createElement('dd');dt.textContent=label;dd.textContent=value;document.getElementById('account-details').append(dt,dd);
        }
        status.textContent='账户会话有效';
        const stats=await fetch(API+'/api/stats/issues');if(!stats.ok)throw Error('统计暂不可用');const data=await stats.json();
        const counts=data.by_status;
        document.getElementById('personal-stats').textContent=account.role==='admin'
            ? `可见全部工单：${data.total} 条；待分配 ${counts.unassigned} 条；待处理 ${counts.pending} 条；处理中 ${counts.processing} 条；已完成 ${counts.resolved} 条。`
            : `我的任务：${data.total} 条；待维修 ${counts.pending} 条；维修中 ${counts.processing} 条；已完成 ${counts.resolved} 条。`;
    }catch(error){status.textContent=error.message;}
})();
