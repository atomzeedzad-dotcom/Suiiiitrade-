import math
from models import VIInputRequest, VICalculationResult

def calculate_graham_number(eps: float, bvps: float) -> float:
    """Calculates the Graham Number. Requires positive EPS and BVPS."""
    if eps < 0 or bvps < 0:
        return 0.0
    return math.sqrt(22.5 * eps * bvps)

def calculate_dcf(
    fcf: float, 
    g1_5: float, 
    g6_10: float, 
    tg: float, 
    dr: float, 
    shares: float
) -> float:
    """Calculates Discounted Cash Flow (DCF) intrinsic value per share."""
    if shares <= 0:
        return 0.0
    
    # Present value of FCF for years 1-5
    pv_fcf_1_5 = 0.0
    current_fcf = fcf
    for year in range(1, 6):
        current_fcf *= (1 + g1_5)
        pv_fcf_1_5 += current_fcf / ((1 + dr) ** year)
        
    # Present value of FCF for years 6-10
    pv_fcf_6_10 = 0.0
    for year in range(6, 11):
        current_fcf *= (1 + g6_10)
        pv_fcf_6_10 += current_fcf / ((1 + dr) ** year)
        
    # Terminal Value
    terminal_value = (current_fcf * (1 + tg)) / (dr - tg) if dr > tg else 0.0
    pv_tv = terminal_value / ((1 + dr) ** 10)
    
    total_intrinsic_value = pv_fcf_1_5 + pv_fcf_6_10 + pv_tv
    return total_intrinsic_value / shares

def calculate_peg(pe: float, growth: float) -> float:
    """Calculates the PEG Ratio."""
    if growth == 0:
        return float('inf')
    # Growth is usually expressed as a whole number percentage in PEG (e.g., 15 for 15%)
    # If passed as 0.15, convert it to 15.
    g = growth * 100 if growth < 1 else growth
    return pe / g

def run_vi_analysis(data: VIInputRequest) -> VICalculationResult:
    graham = calculate_graham_number(data.eps, data.book_value_per_share)
    dcf = calculate_dcf(
        data.free_cash_flow, 
        data.growth_rate_1_to_5,
        data.growth_rate_6_to_10,
        data.terminal_growth_rate,
        data.discount_rate,
        data.shares_outstanding
    )
    peg = calculate_peg(data.pe_ratio, data.earnings_growth_rate)
    
    # Simple undervaluation logic based on DCF and Graham
    is_undervalued = data.current_price < dcf and data.current_price < graham
    
    return VICalculationResult(
        graham_number=round(graham, 2),
        dcf_value=round(dcf, 2),
        peg_ratio=round(peg, 2),
        is_undervalued=is_undervalued
    )
