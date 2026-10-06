"use client";

import { useState, useEffect } from "react";
import { motion } from "framer-motion";
import { Calculator } from "lucide-react";

interface VICalculatorProps {
  fundamentals?: any;
  price?: number;
}

export default function VICalculator({ fundamentals, price }: VICalculatorProps) {
  const [params, setParams] = useState({
    eps: 5.5,
    bookValue: 20.0,
    price: 150.0,
    fcf: 1000.0,
    growth1_5: 15,
    growth6_10: 10,
    terminalGrowth: 3,
    discountRate: 10,
    shares: 100,
    peRatio: 25,
    earningsGrowth: 15
  });

  const [result, setResult] = useState<any>(null);
  const [loading, setLoading] = useState(false);

  // Sync props to local state when they arrive
  useEffect(() => {
    if (fundamentals && price) {
      setParams({
        eps: fundamentals.eps || 0,
        bookValue: fundamentals.book_value || 0,
        price: price || 0,
        fcf: fundamentals.fcf || 0,
        growth1_5: (fundamentals.earnings_growth || 0.15) * 100,
        growth6_10: (fundamentals.earnings_growth || 0.15) * 100 * 0.7, // Assume slight drop off
        terminalGrowth: 3,
        discountRate: 10,
        shares: fundamentals.shares || 100,
        peRatio: fundamentals.pe_ratio || 0,
        earningsGrowth: (fundamentals.earnings_growth || 0.15) * 100
      });
      // Optionally auto-calculate when new data arrives
      setResult(null);
    }
  }, [fundamentals, price]);

  const calculate = async () => {
    setLoading(true);
    try {
      const res = await fetch("http://localhost:8000/api/vi-calculator", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          eps: params.eps,
          book_value_per_share: params.bookValue,
          current_price: params.price,
          free_cash_flow: params.fcf,
          growth_rate_1_to_5: params.growth1_5 / 100,
          growth_rate_6_to_10: params.growth6_10 / 100,
          terminal_growth_rate: params.terminalGrowth / 100,
          discount_rate: params.discountRate / 100,
          shares_outstanding: params.shares,
          pe_ratio: params.peRatio,
          earnings_growth_rate: params.earningsGrowth
        })
      });
      const data = await res.json();
      setResult(data);
    } catch (e) {
      console.error(e);
    }
    setLoading(false);
  };

  const handleSliderChange = (key: keyof typeof params, value: number) => {
    setParams(prev => ({ ...prev, [key]: value }));
  };
  
  const handleInputChange = (key: keyof typeof params, value: string) => {
    setParams(prev => ({ ...prev, [key]: parseFloat(value) || 0 }));
  };

  return (
    <motion.div 
      initial={{ opacity: 0, scale: 0.95 }}
      animate={{ opacity: 1, scale: 1 }}
      className="glass-panel p-6"
      id="vi"
    >
      <div className="flex items-center gap-3 mb-6">
        <div className="p-3 bg-purple-500/10 rounded-xl">
          <Calculator className="w-6 h-6 text-purple-600 dark:text-purple-400" />
        </div>
        <div>
          <h2 className="text-xl font-bold">เครื่องมือวิเคราะห์มูลค่าพื้นฐาน (VI Engine)</h2>
          <p className="text-sm text-foreground/60">ดึงข้อมูลจริงจากงบการเงินล่าสุด</p>
        </div>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-8">
        {/* Controls */}
        <div className="space-y-6">
          <div className="grid grid-cols-2 gap-4">
            <div>
              <label className="block text-sm font-medium mb-1 opacity-80">ราคาปัจจุบัน ($)</label>
              <input type="number" value={params.price} onChange={(e) => handleInputChange('price', e.target.value)} className="w-full p-2 rounded-lg bg-black/5 dark:bg-white/5 border border-black/10 dark:border-white/10 outline-none" />
            </div>
            <div>
              <label className="block text-sm font-medium mb-1 opacity-80">Free Cash Flow ($)</label>
              <input type="number" value={params.fcf} onChange={(e) => handleInputChange('fcf', e.target.value)} className="w-full p-2 rounded-lg bg-black/5 dark:bg-white/5 border border-black/10 dark:border-white/10 outline-none" />
            </div>
          </div>
          
          <div className="grid grid-cols-2 gap-4">
            <div>
              <label className="block text-sm font-medium mb-1 opacity-80">EPS ($)</label>
              <input type="number" value={params.eps} onChange={(e) => handleInputChange('eps', e.target.value)} className="w-full p-2 rounded-lg bg-black/5 dark:bg-white/5 border border-black/10 dark:border-white/10 outline-none" />
            </div>
            <div>
              <label className="block text-sm font-medium mb-1 opacity-80">Book Value ($)</label>
              <input type="number" value={params.bookValue} onChange={(e) => handleInputChange('bookValue', e.target.value)} className="w-full p-2 rounded-lg bg-black/5 dark:bg-white/5 border border-black/10 dark:border-white/10 outline-none" />
            </div>
          </div>

          <div className="space-y-2 pt-4">
            <div className="flex justify-between text-sm">
              <label className="font-medium text-foreground/80">Discount Rate (%)</label>
              <span className="text-blue-600 font-bold">{params.discountRate}%</span>
            </div>
            <input 
              type="range" min="1" max="20" step="0.5"
              value={params.discountRate}
              onChange={(e) => handleSliderChange('discountRate', parseFloat(e.target.value))}
              className="w-full accent-blue-500"
            />
          </div>

          <div className="space-y-2">
            <div className="flex justify-between text-sm">
              <label className="font-medium text-foreground/80">Terminal Growth Rate (%)</label>
              <span className="text-blue-600 font-bold">{params.terminalGrowth}%</span>
            </div>
            <input 
              type="range" min="0" max="10" step="0.5"
              value={params.terminalGrowth}
              onChange={(e) => handleSliderChange('terminalGrowth', parseFloat(e.target.value))}
              className="w-full accent-blue-500"
            />
          </div>

          <div className="space-y-2">
            <div className="flex justify-between text-sm">
              <label className="font-medium text-foreground/80">Growth Rate (Years 1-5) (%)</label>
              <span className="text-blue-600 font-bold">{params.growth1_5.toFixed(1)}%</span>
            </div>
            <input 
              type="range" min="0" max="100" step="1"
              value={params.growth1_5}
              onChange={(e) => handleSliderChange('growth1_5', parseFloat(e.target.value))}
              className="w-full accent-blue-500"
            />
          </div>

          <button 
            onClick={calculate}
            className="w-full py-3 bg-blue-600 hover:bg-blue-700 text-white rounded-xl font-medium transition-colors shadow-lg shadow-blue-500/30"
          >
            {loading ? "กำลังคำนวณ..." : "คำนวณมูลค่า"}
          </button>
        </div>

        {/* Results */}
        <div className="bg-black/5 dark:bg-white/5 rounded-2xl p-6 border border-black/10 dark:border-white/10 flex flex-col justify-center">
          {result ? (
            <div className="space-y-6">
              <div className="flex justify-between items-center pb-4 border-b border-black/10 dark:border-white/10">
                <span className="text-foreground/70">มูลค่าตามสูตร DCF</span>
                <span className="text-2xl font-bold">${result.dcf_value}</span>
              </div>
              <div className="flex justify-between items-center pb-4 border-b border-black/10 dark:border-white/10">
                <span className="text-foreground/70">Graham Number</span>
                <span className="text-2xl font-bold">${result.graham_number}</span>
              </div>
              <div className="flex justify-between items-center pb-4 border-b border-black/10 dark:border-white/10">
                <span className="text-foreground/70">PEG Ratio</span>
                <span className="text-2xl font-bold">{result.peg_ratio}</span>
              </div>
              
              <div className={`mt-4 p-4 rounded-xl text-center font-bold ${
                result.is_undervalued 
                  ? 'bg-green-500/20 text-green-700 dark:text-green-400' 
                  : 'bg-red-500/20 text-red-700 dark:text-red-400'
              }`}>
                {result.is_undervalued ? 'หุ้นต่ำกว่ามูลค่าที่แท้จริง (Undervalued)' : 'หุ้นสูงกว่ามูลค่าที่แท้จริง (Overvalued)'}
              </div>
            </div>
          ) : (
            <div className="text-center text-foreground/50 h-full flex flex-col items-center justify-center">
              <Calculator className="w-12 h-12 mb-4 opacity-20" />
              <p>ค้นหาหุ้นด้านบนเพื่อดึงข้อมูลจริง หรือปรับตั้งค่าพารามิเตอร์แล้วกด "คำนวณมูลค่า"</p>
            </div>
          )}
        </div>
      </div>
    </motion.div>
  );
}
