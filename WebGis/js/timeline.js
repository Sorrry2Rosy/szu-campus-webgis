/* ==========================================================
   timeline.js — A7 月份时间轴动态播放控制器
   课程主线对应：
     - 课件第七讲《在线动画与HTML5》：定时器状态机驱动时空序列帧更新
     - DOM 事件交互与与 spatial-analysis.js / ECharts 月度趋势图双向协同
   ========================================================== */
(function () {
    'use strict';

    let months = [];
    let currentIndex = -1; // -1 表示「全部月份」
    let mode = 'cumulative'; // 'cumulative' | 'monthly'
    let speed = 1;
    let timerId = null;

    let elPlay = null;
    let elPrev = null;
    let elNext = null;
    let elSlider = null;
    let elTicks = null;
    let elLabel = null;
    let elMode = null;
    let elSpeed = null;
    let elAll = null;

    function stopPlayback() {
        if (timerId !== null) {
            clearInterval(timerId);
            timerId = null;
        }
        if (elPlay) {
            elPlay.textContent = '▶ 播放';
            elPlay.classList.remove('is-playing');
            elPlay.setAttribute('aria-label', '播放月份动画');
        }
    }

    function startPlayback() {
        if (!months.length) return;
        stopPlayback();

        // 从「全部」或最后一月点播放时，自动从首月开始演播
        if (currentIndex < 0 || currentIndex >= months.length - 1) {
            setIndex(0);
        }

        elPlay.textContent = '⏸ 暂停';
        elPlay.classList.add('is-playing');
        elPlay.setAttribute('aria-label', '暂停月份动画');

        const intervalMs = Math.round(1800 / speed);
        timerId = setInterval(function () {
            if (currentIndex >= months.length - 1) {
                setIndex(0);
            } else {
                setIndex(currentIndex + 1);
            }
        }, intervalMs);
    }

    function updateUI() {
        if (!elLabel || !elSlider || !elAll) return;

        if (currentIndex < 0 || !months.length) {
            elAll.classList.add('is-active');
            elLabel.textContent = months.length
                ? '全部月份（' + months[0] + ' ~ ' + months[months.length - 1] + '）'
                : '暂无月份数据';
            if (months.length) elSlider.value = String(months.length - 1);
        } else {
            elAll.classList.remove('is-active');
            const m = months[currentIndex];
            elLabel.textContent = m + ' · ' + (mode === 'cumulative' ? '累计分布' : '当期新增');
            elSlider.value = String(currentIndex);
        }

        if (elTicks) {
            elTicks.querySelectorAll('.tl-tick').forEach(btn => {
                const idx = Number(btn.dataset.index);
                btn.classList.toggle('is-active', idx === currentIndex);
            });
        }
    }

    function setIndex(idx) {
        if (!months.length) {
            currentIndex = -1;
            updateUI();
            window.SZUAnalysis.setTimeFilter(null, mode);
            return;
        }
        if (idx < 0) {
            currentIndex = -1;
            updateUI();
            window.SZUAnalysis.setTimeFilter(null, mode);
            return;
        }
        currentIndex = Math.max(0, Math.min(months.length - 1, idx));
        updateUI();
        window.SZUAnalysis.setTimeFilter(months[currentIndex], mode);
    }

    function rebuildTicks(newMonths) {
        stopPlayback();
        months = Array.isArray(newMonths) ? newMonths : [];
        currentIndex = -1;

        if (elSlider) {
            elSlider.min = '0';
            elSlider.max = String(Math.max(0, months.length - 1));
            elSlider.value = String(Math.max(0, months.length - 1));
            elSlider.disabled = months.length === 0;
        }

        if (elTicks) {
            elTicks.innerHTML = '';
            months.forEach((m, idx) => {
                const btn = document.createElement('button');
                btn.type = 'button';
                btn.className = 'tl-tick';
                btn.dataset.index = String(idx);
                btn.textContent = m.slice(2);
                btn.addEventListener('click', function () {
                    stopPlayback();
                    setIndex(idx);
                });
                elTicks.appendChild(btn);
            });
        }

        updateUI();
    }

    function init() {
        elPlay = document.getElementById('tl-play');
        elPrev = document.getElementById('tl-prev');
        elNext = document.getElementById('tl-next');
        elSlider = document.getElementById('tl-slider');
        elTicks = document.getElementById('tl-ticks');
        elLabel = document.getElementById('tl-current-label');
        elMode = document.getElementById('tl-mode');
        elSpeed = document.getElementById('tl-speed');
        elAll = document.getElementById('tl-all');

        if (!elPlay || !window.SZUAnalysis) return;

        elPlay.addEventListener('click', function () {
            if (timerId !== null) stopPlayback();
            else startPlayback();
        });

        elPrev.addEventListener('click', function () {
            stopPlayback();
            if (!months.length) return;
            if (currentIndex <= 0) setIndex(months.length - 1);
            else setIndex(currentIndex - 1);
        });

        elNext.addEventListener('click', function () {
            stopPlayback();
            if (!months.length) return;
            if (currentIndex < 0 || currentIndex >= months.length - 1) setIndex(0);
            else setIndex(currentIndex + 1);
        });

        elSlider.addEventListener('input', function () {
            stopPlayback();
            setIndex(Number(elSlider.value));
        });

        elMode.addEventListener('change', function () {
            mode = elMode.value === 'monthly' ? 'monthly' : 'cumulative';
            if (currentIndex >= 0 && months[currentIndex]) {
                updateUI();
                window.SZUAnalysis.setTimeFilter(months[currentIndex], mode);
            } else {
                updateUI();
            }
        });

        elSpeed.addEventListener('change', function () {
            const val = Number(elSpeed.value);
            speed = Number.isFinite(val) && val > 0 ? val : 1;
            if (timerId !== null) startPlayback();
        });

        elAll.addEventListener('click', function () {
            stopPlayback();
            setIndex(-1);
        });

        window.SZUAnalysis.onDataChanged(rebuildTicks);
        window.SZUAnalysis.onReady(rebuildTicks);
    }

    window.SZUTimeline = {
        jumpToMonth: function (month) {
            stopPlayback();
            const idx = months.indexOf(month);
            if (idx >= 0) setIndex(idx);
        },
        resetAll: function () {
            stopPlayback();
            setIndex(-1);
        }
    };

    document.addEventListener('DOMContentLoaded', init);
})();
