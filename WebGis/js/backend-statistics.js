// 与 PostGIS 统计结果交叉核对，仅在口径不一致或请求失败时显示提示。
(function(){
    let sequence=0,controller=null;
    const notice=document.createElement('p');
    notice.className='stat-check-note';
    notice.hidden=true;
    notice.setAttribute('role','status');
    const toolbar=document.querySelector('.analysis-toolbar');
    if(toolbar) toolbar.after(notice);
    window.addEventListener('campus-analysis-refresh',async event=>{
        const current=++sequence;
        controller?.abort();
        controller=new AbortController();
        const requestController=controller;
        const state=event.detail;
        if(!window.campusAccount){notice.hidden=true;return;}
        const params=new URLSearchParams();
        if(state.category)params.set('category',state.category);
        if(state.activeMonth){
            const bounds=CampusUtils.monthBounds(state.activeMonth);
            if(state.timeMode==='monthly')params.set('start',bounds.start);
            params.set('end',bounds.end);
        }
        const statuses=state.status==='open'?['unassigned','pending','processing']:[state.status||null];
        notice.hidden=true;
        notice.textContent='';
        notice.title='';
        const timer=setTimeout(()=>requestController.abort(),8000);
        try{
            let zoneTotal=0,heatTotal=0,timeTotal=0;
            const units={};
            for(const status of statuses){
                if(status)params.set('status',status);else params.delete('status');
                const values=await Promise.all(['zones','heatmap','timeline'].map(async type=>{
                    const response=await fetch(API+'/api/statistics/'+type+'?'+params,{signal:requestController.signal});
                    if(!response.ok)throw Error('统计接口 '+response.status);
                    return response.json();
                }));
                zoneTotal+=values[0].total;
                heatTotal+=values[1].total;
                timeTotal+=values[2].items.reduce((total,item)=>total+item.new_count,0);
                for(const item of values[0].items) units[item.unit_id]=(units[item.unit_id]||0)+item.count;
            }
            if(current!==sequence)return;
            const unitMatch=Object.keys({...units,...state.units}).every(key=>(units[key]||0)===(state.units[key]||0));
            const ok=zoneTotal===state.count&&heatTotal===state.count&&timeTotal===state.count&&unitMatch;
            notice.hidden=ok;
            notice.textContent=ok ? '' :
                `统计口径需复核：地图 ${state.count} 条，分区 ${zoneTotal} 条、热力图 ${heatTotal} 条、时间轴 ${timeTotal} 条。`;
            notice.title=ok ? '' :
                'PostGIS 分区计数、热力图或时间轴与地图不一致，请核查筛选条件与分区归属。';
        }catch(error){
            if(current===sequence){
                notice.hidden=false;
                notice.textContent='统计服务暂不可用，当前图表按本次加载的工单计算。';
                notice.title='PostGIS 统计接口请求失败或超时。';
            }
        }
        finally{clearTimeout(timer);}
    });
})();
