"use client";

import { useEffect, useState } from "react";
import { motion, AnimatePresence } from "framer-motion";
import { TrendingUp, TrendingDown, Clock, ExternalLink } from "lucide-react";

interface TickerDashboardProps {
  tickerData: any;
  livePrice: number | null;
  priceDirection: "up" | "down" | null;
  news: any[];
}

export default function TickerDashboard({ tickerData, livePrice, priceDirection, news }: TickerDashboardProps) {
  const isMutualFund = tickerData?.is_mutual_fund;
  const [flashKey, setFlashKey] = useState(0);

  // Trigger re-animation on price tick
  useEffect(() => {
    if (livePrice) {
      setFlashKey(prev => prev + 1);
    }
  }, [livePrice]);

  return (
    <div className="flex flex-col gap-6">
      {/* Tickers */}
      <AnimatePresence mode="wait">
        {tickerData ? (
          <motion.div
            key={tickerData.symbol}
            initial={{ opacity: 0, y: 20 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: -20 }}
            className="glass-panel p-8 flex flex-col gap-6 relative overflow-hidden"
          >
            <div className="flex justify-between items-start">
              <div>
                <h3 className="text-4xl font-bold tracking-tight">{tickerData.symbol}</h3>
                <p className="text-foreground/60 text-lg mt-1">{tickerData.name}</p>
              </div>
              <div className="p-3 rounded-2xl bg-blue-500/10 text-blue-600 dark:text-blue-400">
                {isMutualFund ? <TrendingUp size={28} /> : <TrendingUp size={28} />}
              </div>
            </div>
            
            {/* Flashing Price Indicator */}
            <div className="flex items-baseline gap-2 mt-4 relative">
              <span className="text-6xl font-semibold z-10">${livePrice?.toFixed(2) || tickerData.price?.toFixed(2) || "N/A"}</span>
              <AnimatePresence>
                {priceDirection && (
                  <motion.div
                    key={flashKey}
                    initial={{ opacity: 1, scale: 0.95 }}
                    animate={{ opacity: 0, scale: 1.05 }}
                    transition={{ duration: 0.8, ease: "easeOut" }}
                    className={`absolute inset-0 -inset-x-4 rounded-xl -z-0 ${
                      priceDirection === "up" ? "bg-green-500/40" : "bg-red-500/40"
                    }`}
                  />
                )}
              </AnimatePresence>
            </div>
            
            <div className="mt-4 pt-6 border-t border-black/5 dark:border-white/5 grid grid-cols-2 gap-4">
              <div>
                <p className="text-sm text-foreground/50">ประเภทสินทรัพย์</p>
                <p className="font-semibold text-lg">{isMutualFund ? "กองทุนรวม (Mutual Fund)" : "หุ้นสามัญ (Stock)"}</p>
              </div>
              <div>
                <p className="text-sm text-foreground/50">P/E Ratio</p>
                <p className="font-semibold text-lg">{tickerData.fundamentals?.pe_ratio?.toFixed(2) || "N/A"}</p>
              </div>
            </div>
          </motion.div>
        ) : (
          <motion.div 
            key="empty"
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            className="glass-panel p-8 flex items-center justify-center text-foreground/40 border-dashed min-h-[250px]"
          >
            <p className="text-lg">กรุณาค้นหาหุ้นหรือกองทุนเพื่อแสดงข้อมูล</p>
          </motion.div>
        )}
      </AnimatePresence>

      {/* News */}
      <div className="glass-panel p-6 flex flex-col gap-4 flex-1">
        <div className="flex items-center gap-2 mb-2 sticky top-0 bg-inherit z-10">
          <Clock className="w-5 h-5 text-blue-500" />
          <h2 className="text-lg font-semibold">ข่าวสารแบบเรียลไทม์</h2>
        </div>
        <div className="flex flex-col gap-3">
          <AnimatePresence>
            {news.map((item, idx) => (
              <motion.a
                key={item.timestamp + idx}
                href={item.url}
                target="_blank"
                rel="noopener noreferrer"
                initial={{ opacity: 0, x: -20 }}
                animate={{ opacity: 1, x: 0 }}
                whileHover={{ scale: 1.02 }}
                className="p-4 rounded-xl bg-black/5 dark:bg-white/5 border border-black/5 dark:border-white/10 text-sm group cursor-pointer transition-colors hover:bg-black/10 dark:hover:bg-white/10 block"
              >
                <div className="flex justify-between items-start gap-2">
                  <p className="font-medium text-foreground/90 line-clamp-2">{item.headline}</p>
                  <ExternalLink className="w-4 h-4 opacity-0 group-hover:opacity-100 transition-opacity flex-shrink-0 text-blue-500" />
                </div>
                <div className="mt-3 flex items-center gap-2">
                  <span className="text-xs font-semibold text-blue-500 bg-blue-500/10 px-2 py-1 rounded-md">{item.publisher}</span>
                  <span className="text-xs text-foreground/50">
                    {new Date(item.timestamp * 1000).toLocaleString('th-TH')}
                  </span>
                </div>
              </motion.a>
            ))}
            {news.length === 0 && (
              <div className="text-center text-sm text-foreground/50 py-8">ค้นหาหุ้นเพื่อดูข่าวสารที่เกี่ยวข้อง...</div>
            )}
          </AnimatePresence>
        </div>
      </div>
    </div>
  );
}
