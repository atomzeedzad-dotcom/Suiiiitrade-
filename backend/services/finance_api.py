import yfinance as yf
from typing import Dict, Any, List

def fetch_ticker_data(symbol: str) -> Dict[str, Any]:
    """Fetches live data and fundamentals for a stock or mutual fund."""
    try:
        ticker = yf.Ticker(symbol)
        info = ticker.info
        
        # Determine if it's a mutual fund or stock based on available fields
        is_mutual_fund = info.get('quoteType') == 'MUTUALFUND'
        
        current_price = info.get('currentPrice') or info.get('regularMarketPrice') or info.get('navPrice') or 0.0
        
        # Fundamentals with fallbacks
        eps = info.get('trailingEps', 0.0)
        book_value = info.get('bookValue', 0.0)
        fcf = info.get('freeCashflow', 0.0)
        pe_ratio = info.get('trailingPE', 0.0)
        shares = info.get('sharesOutstanding', 1000000) # Fallback to 1M if not found
        
        # Growth estimates (fallback if missing)
        earnings_growth = info.get('earningsGrowth', 0.05)
        
        # Return standardized payload
        return {
            "symbol": symbol.upper(),
            "name": info.get('shortName', symbol.upper()),
            "price": current_price,
            "is_mutual_fund": is_mutual_fund,
            "fundamentals": {
                "eps": eps,
                "book_value": book_value,
                "fcf": fcf,
                "pe_ratio": pe_ratio,
                "shares": shares,
                "earnings_growth": earnings_growth
            }
        }
    except Exception as e:
        print(f"Error fetching {symbol}: {e}")
        return {"error": str(e)}

def fetch_ticker_news(symbol: str) -> List[Dict[str, Any]]:
    """Fetches news for a given ticker."""
    try:
        ticker = yf.Ticker(symbol)
        news = ticker.news
        results = []
        for item in news[:5]: # Top 5 news items
            results.append({
                "headline": item.get('title', 'No Title'),
                "url": item.get('link', '#'),
                "publisher": item.get('publisher', 'Unknown'),
                "timestamp": item.get('providerPublishTime', 0)
            })
        return results
    except Exception as e:
        print(f"Error fetching news for {symbol}: {e}")
        return []
