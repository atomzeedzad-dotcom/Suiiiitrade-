'use client';
import { useState, useEffect } from 'react';
import { motion, AnimatePresence } from 'framer-motion';

type Holding = {
  id?: number;
  symbol: string;
  qty: number;
  value: number;
};

export default function PortfolioManager({ 
  holdings, 
  onAdd, 
  onRemove 
}: { 
  holdings: Holding[], 
  onAdd: (h: Holding) => void, 
  onRemove: (idx: number) => void 
}) {
  const [symbol, setSymbol] = useState('');
  const [qty, setQty] = useState('');

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (symbol && qty) {
      onAdd({ symbol: symbol.toUpperCase(), qty: parseFloat(qty), value: parseFloat(qty) * 150.0 }); // Mock value
      setSymbol('');
      setQty('');
    }
  };

  return (
    <div className="flex flex-col h-full w-full">
      <form onSubmit={handleSubmit} className="flex gap-2 mb-6">
        <input 
          type="text" 
          value={symbol}
          onChange={e => setSymbol(e.target.value)}
          placeholder="Symbol" 
          required 
          className="w-1/3 bg-black/5 dark:bg-white/5 border border-black/10 rounded-lg px-3 py-2 text-sm outline-none"
        />
        <input 
          type="number" 
          value={qty}
          onChange={e => setQty(e.target.value)}
          placeholder="Qty" 
          step="0.01" 
          required 
          className="w-1/3 bg-black/5 dark:bg-white/5 border border-black/10 rounded-lg px-3 py-2 text-sm outline-none"
        />
        <button type="submit" className="w-1/3 bg-indigo-600 hover:bg-indigo-700 text-white rounded-lg text-sm font-medium transition">
          เพิ่มเข้าพอร์ต
        </button>
      </form>

      <div className="overflow-y-auto flex-1">
        <table className="w-full text-left text-sm">
          <thead className="opacity-60 text-xs border-b border-black/10 dark:border-white/10 sticky top-0 bg-transparent backdrop-blur-md">
            <tr>
              <th className="pb-2">Asset</th>
              <th className="pb-2">Qty</th>
              <th className="pb-2 text-right">Value ($)</th>
              <th className="pb-2 text-right">Action</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-black/5 dark:divide-white/5">
            <AnimatePresence>
              {holdings.map((h, i) => (
                <motion.tr 
                  key={`${h.symbol}-${i}`}
                  initial={{ opacity: 0, y: 10 }}
                  animate={{ opacity: 1, y: 0 }}
                  exit={{ opacity: 0, x: -10 }}
                  className="hover:bg-black/5 dark:hover:bg-white/5 transition"
                >
                  <td className="py-3 font-semibold">{h.symbol}</td>
                  <td className="py-3">{h.qty}</td>
                  <td className="py-3 text-right font-mono">${h.value.toLocaleString(undefined, {minimumFractionDigits:2})}</td>
                  <td className="py-3 text-right">
                    <button onClick={() => onRemove(i)} className="text-red-500 hover:text-red-700 transition">Del</button>
                  </td>
                </motion.tr>
              ))}
            </AnimatePresence>
          </tbody>
        </table>
        {holdings.length === 0 && (
          <div className="text-center py-8 opacity-50 text-sm">ยังไม่มีสินทรัพย์ในพอร์ต</div>
        )}
      </div>
    </div>
  );
}
