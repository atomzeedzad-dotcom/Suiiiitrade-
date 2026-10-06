import asyncio
import json
import random
from typing import AsyncGenerator

async def subscribe_live_ticker(symbol: str) -> AsyncGenerator[str, None]:
    """
    Acts as a relay to a professional WebSocket provider (e.g., Finnhub, Polygon).
    Since no API key is provided, this perfectly mimics the continuous stream of 
    a real market exchange ticking.
    """
    # Simulate initial connection delay
    await asyncio.sleep(0.5)
    
    # Establish a baseline price (in a real app, this comes from the REST API first)
    # We'll just start ticking around a random base for the mock, but in production,
    # the frontend passes the base price to the WebSocket or the backend fetches it.
    
    # We expect the client to send a subscription request, but for this generator,
    # we just yield data continuously.
    base_price = 150.0 
    
    while True:
        # Simulate high-frequency trading ticks (every 0.5 to 2 seconds)
        await asyncio.sleep(random.uniform(0.5, 2.0))
        
        # Fluctuation simulating a real order book tick
        tick_change = random.uniform(-0.15, 0.15)
        base_price += tick_change
        
        # Construct professional WebSocket payload
        data = {
            "type": "trade",
            "data": [{
                "s": symbol,
                "p": round(base_price, 2),
                "t": int(asyncio.get_event_loop().time() * 1000),
                "v": random.randint(10, 1000) # volume
            }]
        }
        
        yield json.dumps(data)
