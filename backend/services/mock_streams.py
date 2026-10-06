import asyncio
import json
import random
from typing import AsyncGenerator

async def generate_stock_data() -> AsyncGenerator[str, None]:
    """Simulates real-time stock price and prediction updates for NVDA and SSYS."""
    base_prices = {"NVDA": 1100.0, "SSYS": 15.0}
    while True:
        # Simulate price movement
        for ticker in base_prices:
            change = random.uniform(-0.02, 0.02)
            base_prices[ticker] = base_prices[ticker] * (1 + change)
        
        data = {
            "type": "TICKER_UPDATE",
            "data": [
                {
                    "symbol": "NVDA",
                    "price": round(base_prices["NVDA"], 2),
                    "predicted_yield_1y": round(random.uniform(0.1, 0.25), 4),
                    "trend": "up" if random.random() > 0.4 else "down"
                },
                {
                    "symbol": "SSYS",
                    "price": round(base_prices["SSYS"], 2),
                    "predicted_yield_1y": round(random.uniform(0.05, 0.15), 4),
                    "trend": "up" if random.random() > 0.5 else "down"
                }
            ]
        }
        yield json.dumps(data)
        await asyncio.sleep(1)  # 1 update per second

async def generate_news_data() -> AsyncGenerator[str, None]:
    """Simulates real-time Thai language financial news updates."""
    thai_news_headlines = [
        "NVDA เปิดตัวชิป AI รุ่นใหม่ ดันยอดขายพุ่ง",
        "นักวิเคราะห์คาดการณ์ SSYS เติบโตแข็งแกร่งในไตรมาสหน้า",
        "ตลาดหุ้นเทคโนโลยีผันผวน กองทุนเทขายทำกำไร",
        "ธนาคารกลางส่งสัญญาณคงอัตราดอกเบี้ย ส่งผลดีต่อหุ้นเติบโต (Growth Stocks)",
        "AI กำลังเปลี่ยนโลกการลงทุน ผู้เชี่ยวชาญแนะจับตา NVDA",
        "บริษัทเทคฯ ทยอยรายงานผลประกอบการไตรมาส 3 ดีกว่าคาด"
    ]
    while True:
        headline = random.choice(thai_news_headlines)
        data = {
            "type": "NEWS_UPDATE",
            "data": {
                "headline": headline,
                "sentiment": random.choice(["positive", "neutral", "negative"]),
                "timestamp": asyncio.get_event_loop().time()
            }
        }
        yield json.dumps(data)
        await asyncio.sleep(5)  # 1 news update every 5 seconds
