from pydantic import BaseModel

class VIInputRequest(BaseModel):
    eps: float
    book_value_per_share: float
    current_price: float
    free_cash_flow: float
    growth_rate_1_to_5: float
    growth_rate_6_to_10: float
    terminal_growth_rate: float
    discount_rate: float
    shares_outstanding: float
    pe_ratio: float
    earnings_growth_rate: float

class VICalculationResult(BaseModel):
    graham_number: float
    dcf_value: float
    peg_ratio: float
    is_undervalued: bool
