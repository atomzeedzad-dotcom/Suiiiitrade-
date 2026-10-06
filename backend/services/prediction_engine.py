import random

def run_expert_prediction(symbol: str, current_price: float):
    # 1. Fundamental Valuation (Mock DCF logic)
    is_undervalued = random.choice([True, False])
    dcf_gap = round(random.uniform(5.0, 25.0), 1)
    dcf_score = f"Undervalued (DCF Gap +{dcf_gap}%)" if is_undervalued else f"Overvalued (DCF Gap -{dcf_gap}%)"
    
    # 2. Macro & Trend (SMA 50 vs 200)
    trend_up = random.choice([True, False])
    sma_score = "Bullish (SMA 50 > 200)" if trend_up else "Bearish (SMA 50 < 200)"
    
    # 3. Sentiment Score
    sentiment_val = round(random.uniform(-1.0, 1.0), 2)
    if sentiment_val > 0.3:
        sent_score = f"Positive ({sentiment_val})"
    elif sentiment_val < -0.3:
        sent_score = f"Negative ({sentiment_val})"
    else:
        sent_score = f"Neutral ({sentiment_val})"
        
    # Synthesize Final Output
    base_yield = dcf_gap if is_undervalued else -dcf_gap
    trend_bonus = 5 if trend_up else -3
    sent_bonus = sentiment_val * 8
    
    expected_yield = round(base_yield + trend_bonus + sent_bonus, 1)
    target_price = round(current_price * (1 + (expected_yield / 100)), 2)
    
    if expected_yield > 15:
        conviction = "Strong Buy"
    elif expected_yield > 5:
        conviction = "Buy"
    elif expected_yield < -10:
        conviction = "Strong Sell"
    elif expected_yield < 0:
        conviction = "Sell"
    else:
        conviction = "Hold"
        
    return {
        "symbol": symbol,
        "target_price": target_price,
        "expected_yield": expected_yield,
        "conviction": conviction,
        "factors": {
            "fundamental": dcf_score,
            "macro_trend": sma_score,
            "sentiment": sent_score
        }
    }
