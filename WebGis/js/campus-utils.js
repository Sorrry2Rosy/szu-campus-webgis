/* 共享规则：WGS84，经度在前，边界属于面，时间采用北京时间。 */
(function () {
    'use strict';
    const offset = 8 * 60 * 60 * 1000;
    function monthOf(value) {
        let text = String(value || '');
        if (!/^\d{4}-\d{2}-\d{2}T/.test(text)) return null;
        if (!/(?:Z|[+-]\d{2}:\d{2})$/i.test(text)) text += '+08:00';
        const date = new Date(text);
        return Number.isFinite(date.getTime()) ? new Date(date.getTime() + offset).toISOString().slice(0, 7) : null;
    }
    function monthBounds(month) {
        const [year, number] = month.split('-').map(Number);
        return {start: new Date(Date.UTC(year, number - 1, 1) - offset).toISOString(),
                end: new Date(Date.UTC(year, number, 1) - offset).toISOString()};
    }
    function parsePoint(value) {
        const parts = value.split(',').map(part => part.trim());
        const numbers = parts.map(Number);
        if (parts.length !== 2 || parts.some(part => !part) || !numbers.every(Number.isFinite)
            || Math.abs(numbers[0]) > 180 || Math.abs(numbers[1]) > 90) {
            throw new Error('请填写有效坐标：经度,纬度');
        }
        return numbers;
    }
    function ringPosition(point, ring) {
        let inside = false;
        const [x,y] = point;
        for (let i=0,j=ring.length-1; i<ring.length; j=i++) {
            const [ax,ay]=ring[j], [bx,by]=ring[i];
            const dx=bx-ax, dy=by-ay, length=Math.hypot(dx,dy);
            if (length > 0 && Math.abs((x-ax)*dy-(y-ay)*dx)/length <= 1e-10
                && x >= Math.min(ax,bx)-1e-10 && x <= Math.max(ax,bx)+1e-10
                && y >= Math.min(ay,by)-1e-10 && y <= Math.max(ay,by)+1e-10) return 0;
            if ((ay>y)!==(by>y) && x<(bx-ax)*(y-ay)/(by-ay)+ax) inside=!inside;
        }
        return inside ? 1 : -1;
    }
    function polygonCovers(point, rings) {
        if (!rings?.length) return false;
        const outer=ringPosition(point,rings[0]);
        if (outer === -1) return false;
        if (outer === 0) return true;
        for (const hole of rings.slice(1)) {
            const position=ringPosition(point,hole);
            if (position === 0) return true;
            if (position === 1) return false;
        }
        return true;
    }
    function covers(point, geometry) {
        if (geometry?.type === 'Polygon') return polygonCovers(point,geometry.coordinates);
        if (geometry?.type === 'MultiPolygon') return geometry.coordinates.some(rings=>polygonCovers(point,rings));
        return false;
    }
    globalThis.CampusUtils=Object.freeze({monthOf,monthBounds,parsePoint,covers});
})();
