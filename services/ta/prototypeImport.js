'use strict';

// Strict, single-symbol daily CSV. Never fills missing prices or dates.
function parseImport(csv, symbol, asOf) {
    if (typeof csv !== 'string' || Buffer.byteLength(csv) > 250000) throw new Error('ไฟล์ต้องเป็น CSV ขนาดไม่เกิน 250 KB');
    symbol = String(symbol || '').trim().toUpperCase();
    if (!/^[A-Z]{1,5}(?:[.-][A-Z])?$/.test(symbol)) throw new Error('ระบุสัญลักษณ์หุ้นสหรัฐ เช่น MSFT');
    const lines = csv.replace(/^\uFEFF/, '').trim().split(/\r?\n/);
    const header = lines.shift().split(',').map(x => x.trim().toLowerCase());
    const fields = ['date', 'open', 'high', 'low', 'close', 'volume'];
    if (header.length !== 6 || new Set(header).size !== 6 || fields.some(x => !header.includes(x))) throw new Error('หัวตารางต้องมี date,open,high,low,close,volume เท่านั้น (ไม่ใส่เครื่องหมายคำพูด)');
    if (lines.length < 60 || lines.length > 2000) throw new Error('ต้องมี 60–2,000 แท่งรายวันที่ปิดแล้ว');
    const today = new Date().toISOString().slice(0, 10);
    let previous = '';
    const bars = lines.map((line, index) => {
        const cells = line.split(',').map(x => x.trim());
        const fail = () => { throw new Error('ข้อมูลไม่ถูกต้องที่แถว ' + (index + 2)); };
        if (cells.length !== 6 || cells.some(x => !x)) fail();
        const row = Object.fromEntries(header.map((key, i) => [key, cells[i]]));
        const date = row.date;
        if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || !Number.isFinite(Date.parse(date)) || new Date(date).toISOString().slice(0, 10) !== date || date >= today || date <= previous) fail();
        previous = date;
        const nums = Object.fromEntries(fields.slice(1).map(key => [key, Number(row[key])]));
        if (Object.values(nums).some(x => !Number.isFinite(x)) || ['open', 'high', 'low', 'close'].some(key => nums[key] <= 0) || nums.volume < 0 || !Number.isInteger(nums.volume) || nums.high < Math.max(nums.open, nums.close) || nums.low > Math.min(nums.open, nums.close) || nums.high < nums.low) fail();
        return { date, ...nums, isClosed: true };
    });
    if (asOf && !bars.some(b => b.date === asOf)) throw new Error('วันที่จำลองต้องตรงกับวันที่ในไฟล์');
    const selected = asOf ? bars.filter(b => b.date <= asOf) : bars;
    if (selected.length < 60) throw new Error('ก่อนวันที่จำลองต้องมีอย่างน้อย 60 แท่ง');
    return { symbol, bars: selected, allBars: bars };
}
module.exports = { parseImport };
