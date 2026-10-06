"use client";

import { useState, useEffect } from "react";
import SearchBar from "@/components/SearchBar";
import TickerDashboard from "@/components/TickerDashboard";
import VICalculator from "@/components/VICalculator";

export default function Home() {
  const [tickerData, setTickerData] = useState<any>(null);
  const [news, setNews] = useState<any[]>([]);
  const [loading, setLoading] = useState(false);
  const [livePrice, setLivePrice] = useState<number | null>(null);
  const [priceDirection, setPriceDirection] = useState<"up" | "down" | null>(null);

  const handleSearch = async (symbol: string) => {
    setLoading(true);
    try {
      // Fetch Fundamentals
      const res = await fetch(`http://localhost:8000/api/search?q=${symbol}`);
      const data = await res.json();
      
      // Fetch News
      const newsRes = await fetch(`http://localhost:8000/api/news?q=${symbol}`);
      const newsData = await newsRes.json();

      setTickerData(data);
      setLivePrice(data.price);
      setNews(newsData.data || []);
      setPriceDirection(null);
    } catch (error) {
      console.error("Error fetching data:", error);
    }
    setLoading(false);
  };

  // WebSocket Live Price Streaming
  useEffect(() => {
    if (!tickerData?.symbol) return;
    
    const ws = new WebSocket(`ws://localhost:8000/ws/live-price/${tickerData.symbol}`);
    
    ws.onmessage = (event) => {
      try {
        const payload = JSON.parse(event.data);
        if (payload.type === "trade" && payload.data?.[0]?.p) {
          const newPrice = payload.data[0].p;
          setLivePrice(prev => {
            if (prev && newPrice > prev) setPriceDirection("up");
            else if (prev && newPrice < prev) setPriceDirection("down");
            return newPrice;
          });
        }
      } catch (e) {
        console.error("WebSocket parse error", e);
      }
    };

    return () => {
      ws.close();
    };
  }, [tickerData?.symbol]);

  return (
    <>
      <header className="mb-6 pt-4 md:pt-0">
        <h1 className="text-3xl font-bold tracking-tight">ภาพรวมพอร์ตโฟลิโอ</h1>
        <p className="text-foreground/60 mt-1">วิเคราะห์หุ้นและมูลค่าพื้นฐานเรียลไทม์ (Live WebSocket Stream)</p>
      </header>

      <SearchBar onSearch={handleSearch} loading={loading} />

      {/* Redesigned Minimal Grid */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-8 items-start">
        <section className="flex flex-col gap-8 h-full">
          <TickerDashboard 
            tickerData={tickerData} 
            livePrice={livePrice} 
            priceDirection={priceDirection} 
            news={news} 
          />
        </section>

        <section id="vi" className="h-full">
          <VICalculator 
            fundamentals={tickerData?.fundamentals} 
            price={livePrice || tickerData?.price} 
          />
        </section>
      </div>
    </>
  );
}
