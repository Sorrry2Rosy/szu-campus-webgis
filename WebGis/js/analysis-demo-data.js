/* ==========================================================
   analysis-demo-data.js — 教学演练工单数据集（72条，2026-07 ~ 2026-12）
   说明：
     - 本文件仅用于《GIS网络开发》课程前端空间统计与时空动画演示；
     - 不代表深圳大学真实设施故障分布或真实维修记录；
     - 所有点位坐标均取自校内真实建筑/场地附近（WGS84 EPSG:4326），
       并经 detail_area.geojson 与 zone_units.geojson 点面归属核验；
     - 不包含任何真实个人姓名、学号或私人联系方式。
   ========================================================== */
(function () {
    'use strict';

    // 72 条教学样本工单：
    // Z17:18, Z10:14, Z14:11, Z6:7(小面积高密度), Z7:7, Z15:5, Z13:4, U0:6
    // 月份分布：2026-07:9, 2026-08:10, 2026-09:17(开学季高峰), 2026-10:13, 2026-11:12, 2026-12:11
    const RAW_SEED = [
        // ---- Z17 教学科研区（粤海北区，18条）----
        { loc: '汇文楼东门外步道',     lng: 113.92970, lat: 22.54116, cat: 'light',    svc: 'campus_lighting',    title: '汇文楼东侧路灯闪烁不亮',       month: '2026-07', day: 6,  st: 'resolved' },
        { loc: '汇文楼连廊南侧',       lng: 113.92952, lat: 22.54082, cat: 'facility', svc: 'teaching_equipment', title: '教室投影幕布无法自动升降',     month: '2026-07', day: 18, st: 'resolved' },
        { loc: '教学楼A座入口',        lng: 113.93184, lat: 22.53550, cat: 'facility', svc: 'teaching_equipment', title: '阶梯教室讲台话筒无声',         month: '2026-08', day: 9,  st: 'resolved' },
        { loc: '教学楼B座二层连廊',    lng: 113.93170, lat: 22.53576, cat: 'road',     svc: 'campus_road',        title: 'B座台阶防滑条松动',            month: '2026-08', day: 21, st: 'resolved' },
        { loc: '教学楼C座北侧',        lng: 113.93145, lat: 22.53621, cat: 'facility', svc: 'campus_network',     title: 'C座西侧Wi-Fi信号频繁掉线',     month: '2026-09', day: 3,  st: 'resolved' },
        { loc: '汇文楼西侧广场',       lng: 113.92898, lat: 22.54068, cat: 'light',    svc: 'campus_lighting',    title: '广场南端庭院灯故障',           month: '2026-09', day: 7,  st: 'resolved' },
        { loc: '汇智楼大厅东侧',       lng: 113.93141, lat: 22.53438, cat: 'facility', svc: 'water_electric',     title: '二层茶水间水龙头滴水',         month: '2026-09', day: 11, st: 'resolved' },
        { loc: '本原楼门前人行道',     lng: 113.93221, lat: 22.53390, cat: 'road',     svc: 'campus_road',        title: '盲道地砖松动翘起',             month: '2026-09', day: 15, st: 'resolved' },
        { loc: '汇真楼北侧通道',       lng: 113.92892, lat: 22.53512, cat: 'facility', svc: 'public_facility',    title: '户外休息座椅木板开裂',         month: '2026-09', day: 22, st: 'resolved' },
        { loc: '汇文楼北侧楼梯口',     lng: 113.92995, lat: 22.54126, cat: 'facility', svc: 'teaching_equipment', title: '多媒体中控屏触控失灵',         month: '2026-10', day: 5,  st: 'resolved' },
        { loc: '教学楼A座东侧',        lng: 113.93190, lat: 22.53546, cat: 'light',    svc: 'campus_lighting',    title: 'A座门前通道地埋灯进水',        month: '2026-10', day: 12, st: 'resolved' },
        { loc: '汇文楼南侧主路',       lng: 113.93052, lat: 22.54018, cat: 'road',     svc: 'campus_road',        title: '雨水井盖行车时异响',           month: '2026-10', day: 20, st: 'processing' },
        { loc: '教学楼B座一层',        lng: 113.93173, lat: 22.53580, cat: 'facility', svc: 'campus_network',     title: '教室有线网口无网络连接',       month: '2026-11', day: 4,  st: 'resolved' },
        { loc: '汇智楼南侧',           lng: 113.93136, lat: 22.53433, cat: 'other',    svc: 'public_facility',    title: '分类垃圾桶盖板卡扣损坏',       month: '2026-11', day: 13, st: 'processing' },
        { loc: '汇文楼西侧走廊',       lng: 113.92870, lat: 22.54056, cat: 'facility', svc: 'water_electric',     title: '走廊感应灯常亮异常',           month: '2026-11', day: 24, st: 'pending' },
        { loc: '本原楼东侧步道',       lng: 113.93226, lat: 22.53386, cat: 'light',    svc: 'campus_lighting',    title: '拐角处两盏路灯未定时开启',     month: '2026-12', day: 2,  st: 'processing' },
        { loc: '教学楼C座大厅',        lng: 113.93141, lat: 22.53617, cat: 'facility', svc: 'teaching_equipment', title: '教室电脑HDMI接口接触不良',     month: '2026-12', day: 9,  st: 'pending' },
        { loc: '汇真楼南门',           lng: 113.92888, lat: 22.53506, cat: 'road',     svc: 'campus_road',        title: '门前减速带固定螺栓缺失',       month: '2026-12', day: 15, st: 'pending' },

        // ---- Z10 学生宿舍区（粤海西南，14条）----
        { loc: '海望楼门前',           lng: 113.93058, lat: 22.53154, cat: 'facility', svc: 'dorm_property',      title: '宿舍楼门禁刷卡响应缓慢',       month: '2026-07', day: 8,  st: 'resolved' },
        { loc: '海山楼北侧通道',       lng: 113.93031, lat: 22.53167, cat: 'light',    svc: 'campus_lighting',    title: '宿舍楼间步道照明偏暗',         month: '2026-07', day: 23, st: 'resolved' },
        { loc: '海星楼东侧',           lng: 113.92978, lat: 22.53160, cat: 'facility', svc: 'water_electric',     title: '楼层饮水机加热灯异常',         month: '2026-08', day: 11, st: 'resolved' },
        { loc: '云鹏楼西侧',           lng: 113.92973, lat: 22.53120, cat: 'facility', svc: 'campus_network',     title: '晚高峰宿舍有线宽带丢包',       month: '2026-08', day: 27, st: 'resolved' },
        { loc: '听山餐厅南侧路口',     lng: 113.92907, lat: 22.53160, cat: 'road',     svc: 'campus_road',        title: '餐厅门前地砖渗水打滑',         month: '2026-09', day: 2,  st: 'resolved' },
        { loc: '海滨小区18栋旁',       lng: 113.93233, lat: 22.53217, cat: 'light',    svc: 'campus_lighting',    title: '小区主巷道一盏路灯熄灭',       month: '2026-09', day: 9,  st: 'resolved' },
        { loc: '海涛楼南侧',           lng: 113.93031, lat: 22.53132, cat: 'facility', svc: 'dorm_property',      title: '公共阳台晾衣架钢丝松弛',       month: '2026-09', day: 17, st: 'resolved' },
        { loc: '海青楼东侧',           lng: 113.93005, lat: 22.53180, cat: 'facility', svc: 'water_electric',     title: '走廊消防栓箱旁轻微渗水',       month: '2026-09', day: 26, st: 'resolved' },
        { loc: '海月楼一层架空层',     lng: 113.93004, lat: 22.53147, cat: 'other',    svc: 'public_facility',    title: '共享单车停放区标识牌倾斜',     month: '2026-10', day: 7,  st: 'resolved' },
        { loc: '云鹤楼北侧',           lng: 113.92942, lat: 22.53135, cat: 'facility', svc: 'dorm_property',      title: '楼道安全门闭门器无法回弹',     month: '2026-10', day: 19, st: 'processing' },
        { loc: '云欧楼门前',           lng: 113.92911, lat: 22.53103, cat: 'road',     svc: 'campus_road',        title: '雨水沟篦子变形需更换',         month: '2026-11', day: 6,  st: 'processing' },
        { loc: '海望楼西侧车棚',       lng: 113.93055, lat: 22.53151, cat: 'light',    svc: 'campus_lighting',    title: '非机动车棚顶灯接触不良',       month: '2026-11', day: 18, st: 'pending' },
        { loc: '海星楼南侧',           lng: 113.92980, lat: 22.53158, cat: 'facility', svc: 'dorm_property',      title: '走廊空调外机冷凝水外溢',       month: '2026-12', day: 4,  st: 'pending' },
        { loc: '听山餐厅东侧步道',     lng: 113.92910, lat: 22.53162, cat: 'facility', svc: 'water_electric',     title: '绿化浇灌阀关闭不严持续漏水',   month: '2026-12', day: 14, st: 'pending' },

        // ---- Z14 学生宿舍区（粤海斋区，11条）----
        { loc: '聚翰斋南侧',           lng: 113.93535, lat: 22.53741, cat: 'facility', svc: 'dorm_property',      title: '宿舍楼单元门电子锁异常',       month: '2026-07', day: 12, st: 'resolved' },
        { loc: '紫薇斋西侧通道',       lng: 113.93462, lat: 22.53707, cat: 'light',    svc: 'campus_lighting',    title: '斋区小路路灯罩破裂',           month: '2026-08', day: 5,  st: 'resolved' },
        { loc: '红豆斋门前',           lng: 113.93433, lat: 22.53676, cat: 'facility', svc: 'water_electric',     title: '一层公共洗手池排水较慢',       month: '2026-08', day: 19, st: 'resolved' },
        { loc: '实验餐厅东侧广场',     lng: 113.93369, lat: 22.53713, cat: 'road',     svc: 'campus_road',        title: '广场边缘石阶缺角',             month: '2026-09', day: 6,  st: 'resolved' },
        { loc: '艺术邨北侧',           lng: 113.93476, lat: 22.53803, cat: 'facility', svc: 'public_facility',    title: '户外休闲长椅螺丝松脱',         month: '2026-09', day: 14, st: 'resolved' },
        { loc: '校友广场南缘',         lng: 113.93353, lat: 22.53760, cat: 'light',    svc: 'campus_lighting',    title: '广场东侧景观灯不亮',           month: '2026-09', day: 28, st: 'resolved' },
        { loc: '紫薇斋一层',           lng: 113.93464, lat: 22.53709, cat: 'facility', svc: 'campus_network',     title: '楼层AP面板指示灯常红',         month: '2026-10', day: 9,  st: 'resolved' },
        { loc: '聚翰斋西侧',           lng: 113.93531, lat: 22.53739, cat: 'other',    svc: 'public_facility',    title: '快递柜旁雨棚排水槽积水',       month: '2026-10', day: 25, st: 'processing' },
        { loc: '红豆斋北侧',           lng: 113.93435, lat: 22.53679, cat: 'facility', svc: 'dorm_property',      title: '二层走廊纱窗脱轨',             month: '2026-11', day: 9,  st: 'processing' },
        { loc: '实验餐厅北门',         lng: 113.93372, lat: 22.53716, cat: 'road',     svc: 'campus_road',        title: '人行道石板局部沉降',           month: '2026-11', day: 26, st: 'pending' },
        { loc: '艺术邨西侧步道',       lng: 113.93473, lat: 22.53801, cat: 'light',    svc: 'campus_lighting',    title: '转角照明杆感应失灵',           month: '2026-12', day: 11, st: 'pending' },

        // ---- Z6 学生宿舍区（沧海南区，2.54 ha，7条 → 刻意构造最高故障密度！）----
        { loc: '春笛楼门前',           lng: 113.93682, lat: 22.53427, cat: 'facility', svc: 'dorm_property',      title: '宿舍楼门禁按钮卡滞',           month: '2026-07', day: 15, st: 'resolved' },
        { loc: '夏筝楼东侧',           lng: 113.93715, lat: 22.53384, cat: 'facility', svc: 'water_electric',     title: '开水房排水地漏反味',           month: '2026-08', day: 14, st: 'resolved' },
        { loc: '秋瑟楼北侧通道',       lng: 113.93722, lat: 22.53326, cat: 'light',    svc: 'campus_lighting',    title: '连廊顶灯频闪影响通行',         month: '2026-09', day: 8,  st: 'resolved' },
        { loc: '冬筑楼门前广场',       lng: 113.93729, lat: 22.53261, cat: 'road',     svc: 'campus_road',        title: '无障碍坡道防滑砖破损',         month: '2026-09', day: 20, st: 'resolved' },
        { loc: '高音楼西侧',           lng: 113.93740, lat: 22.53421, cat: 'facility', svc: 'campus_network',     title: '楼栋宿舍区无线网络波动',       month: '2026-10', day: 14, st: 'processing' },
        { loc: '低音楼南侧',           lng: 113.93779, lat: 22.53312, cat: 'facility', svc: 'dorm_property',      title: '公共洗衣房插座松动',           month: '2026-11', day: 15, st: 'pending' },
        { loc: '夏筝楼北侧步道',       lng: 113.93718, lat: 22.53387, cat: 'light',    svc: 'campus_lighting',    title: '楼宇间庭院灯夜间不亮',         month: '2026-12', day: 6,  st: 'pending' },

        // ---- Z7 教学科研区（沧海校区，7条）----
        { loc: '致艺楼南侧广场',       lng: 113.93466, lat: 22.53213, cat: 'light',    svc: 'campus_lighting',    title: '南广场西侧路灯熄灭',           month: '2026-07', day: 20, st: 'resolved' },
        { loc: '致真楼门前',           lng: 113.93614, lat: 22.53248, cat: 'facility', svc: 'teaching_equipment', title: '报告厅翻页笔接收器损坏',       month: '2026-08', day: 24, st: 'resolved' },
        { loc: '致理楼A座东侧',        lng: 113.93483, lat: 22.53067, cat: 'facility', svc: 'water_electric',     title: '实验楼卫生间水箱长流水',       month: '2026-09', day: 12, st: 'resolved' },
        { loc: '致理楼B座连廊',        lng: 113.93519, lat: 22.53143, cat: 'road',     svc: 'campus_road',        title: '连廊伸缩缝盖板翘起',           month: '2026-09', day: 25, st: 'resolved' },
        { loc: '演播厅北门',           lng: 113.93563, lat: 22.53209, cat: 'facility', svc: 'public_facility',    title: '门厅指示灯箱背光故障',         month: '2026-10', day: 21, st: 'resolved' },
        { loc: '致理楼C座一层',        lng: 113.93548, lat: 22.53146, cat: 'facility', svc: 'campus_network',     title: '机房外走廊网络接口损坏',       month: '2026-11', day: 20, st: 'processing' },
        { loc: '致艺楼西侧步道',       lng: 113.93463, lat: 22.53210, cat: 'other',    svc: 'public_facility',    title: '引导标识牌字迹脱落',           month: '2026-12', day: 12, st: 'pending' },

        // ---- Z15 体育运动区（元平馆片区，5条）----
        { loc: '元平体育馆南门',       lng: 113.93377, lat: 22.53887, cat: 'facility', svc: 'public_facility',    title: '馆外饮水点按压阀卡住',         month: '2026-07', day: 26, st: 'resolved' },
        { loc: '游泳馆东侧步道',       lng: 113.93383, lat: 22.53966, cat: 'road',     svc: 'campus_road',        title: '馆外防滑地垫边缘卷起',         month: '2026-09', day: 10, st: 'resolved' },
        { loc: '飞碟广场西侧',         lng: 113.93277, lat: 22.53886, cat: 'light',    svc: 'campus_lighting',    title: '高杆灯一组光源暗淡',           month: '2026-10', day: 17, st: 'processing' },
        { loc: '汇研楼北侧道路',       lng: 113.93707, lat: 22.53984, cat: 'facility', svc: 'public_facility',    title: '健身器材限位橡胶垫脱落',       month: '2026-11', day: 11, st: 'pending' },
        { loc: '高尔夫准备区南侧',     lng: 113.93536, lat: 22.54165, cat: 'other',    svc: 'public_facility',    title: '防护网下沿卡扣松脱',           month: '2026-12', day: 8,  st: 'pending' },

        // ---- Z13 体育运动区（南区运动场，4条）----
        { loc: '南区运动场看台西侧',   lng: 113.93357, lat: 22.53361, cat: 'facility', svc: 'public_facility',    title: '室外篮球架篮网破损',           month: '2026-08', day: 16, st: 'resolved' },
        { loc: '南区运动场东侧跑道',   lng: 113.93411, lat: 22.53423, cat: 'road',     svc: 'campus_road',        title: '塑胶跑道边缘局部起皮',         month: '2026-09', day: 19, st: 'resolved' },
        { loc: '南区运动场西南角',     lng: 113.93303, lat: 22.53299, cat: 'light',    svc: 'campus_lighting',    title: '球场照明灯杆开关箱异常',       month: '2026-10', day: 28, st: 'processing' },
        { loc: '南区运动场北侧入口',   lng: 113.93357, lat: 22.53423, cat: 'facility', svc: 'public_facility',    title: '球场围网门插销变形',           month: '2026-12', day: 16, st: 'pending' },

        // ---- U0 校内未分区（公共道路/餐饮/酒店等，6条）----
        { loc: '南区餐厅东门外',       lng: 113.93593, lat: 22.53318, cat: 'road',     svc: 'campus_road',        title: '餐厅门前非机动车道坑洼',       month: '2026-07', day: 10, st: 'resolved' },
        { loc: '金工坊北侧道路',       lng: 113.92708, lat: 22.53431, cat: 'light',    svc: 'campus_lighting',    title: '道路弯道处路灯故障',           month: '2026-08', day: 28, st: 'resolved' },
        { loc: '文山湖酒店南侧步道',   lng: 113.92914, lat: 22.53291, cat: 'facility', svc: 'public_facility',    title: '湖畔护栏连接件松动',           month: '2026-09', day: 16, st: 'resolved' },
        { loc: '晨风餐厅西侧',         lng: 113.92646, lat: 22.53115, cat: 'facility', svc: 'water_electric',     title: '门外雨水口落叶淤堵积水',       month: '2026-10', day: 11, st: 'processing' },
        { loc: '现代出版研究中心旁',   lng: 113.92658, lat: 22.53345, cat: 'other',    svc: 'public_facility',    title: '路边指示立牌贴面翘起',         month: '2026-11', day: 22, st: 'pending' },
        { loc: '南区餐厅西侧转角',     lng: 113.93590, lat: 22.53316, cat: 'light',    svc: 'campus_lighting',    title: '主干道人行横道补光灯熄灭',     month: '2026-12', day: 18, st: 'pending' }
    ];

    function pad2(n) {
        return n < 10 ? '0' + n : String(n);
    }

    function getDemoIssues() {
        return RAW_SEED.map(function (item, idx) {
            const hour = 8 + (idx * 3) % 13;
            const min = (idx * 17) % 60;
            const assigned = item.st !== 'pending' || item.day % 2 === 0;
            const teams = {
                campus_lighting:'照明维修组', campus_road:'道路维修组', dorm_property:'宿舍维修组',
                water_electric:'水电维修组', campus_network:'网络保障组', teaching_equipment:'教学设备组'
            };
            return {
                id: 9001 + idx,
                title: item.title,
                category: item.cat,
                service_category: item.svc,
                status: assigned ? item.st : "unassigned",
                assignee: assigned ? (teams[item.svc] || "综合设施维修组") : "",
                lat: item.lat,
                lng: item.lng,
                location_desc: item.loc,
                created_at: item.month + '-' + pad2(item.day) + 'T' + pad2(hour) + ':' + pad2(min) + ':00',
                source: idx % 3 === 0 ? 'inspection' : 'student',
                is_mock: true
            };
        });
    }

    window.SZUAnalysisDemoData = {
        getDemoIssues: getDemoIssues
    };
})();
