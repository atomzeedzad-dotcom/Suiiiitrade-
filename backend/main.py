from fastapi import FastAPI, Depends, HTTPException, Query
from fastapi.middleware.cors import CORSMiddleware
from sqlalchemy.orm import Session
from pydantic import BaseModel
import yfinance as yf

from .database import SessionLocal, PortfolioItem
from .services.prediction_engine import run_expert_prediction
from .services.finance_api import fetch_ticker_data, fetch_ticker_news

app = FastAPI()

app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)

def get_db():
    db = SessionLocal()
    try:
        yield db
    finally:
        db.close()

class PortfolioCreate(BaseModel):
    symbol: str
    quantity: float
    average_cost: float

@app.get("/api/portfolio")
def get_portfolio(db: Session = Depends(get_db)):
    items = db.query(PortfolioItem).all()
    # Mock fetching live prices for these holdings
    result = []
    for item in items:
        # Very simplified mock price for demo, normally use yf.Ticker(item.symbol).fast_info['lastPrice']
        live_price = 150.0 
        result.append({
            "id": item.id,
            "symbol": item.symbol,
            "quantity": item.quantity,
            "average_cost": item.average_cost,
            "live_price": live_price,
            "value": live_price * item.quantity
        })
    return result

@app.post("/api/portfolio")
def add_portfolio_item(item: PortfolioCreate, db: Session = Depends(get_db)):
    db_item = PortfolioItem(symbol=item.symbol, quantity=item.quantity, average_cost=item.average_cost)
    db.add(db_item)
    db.commit()
    db.refresh(db_item)
    return db_item

@app.get("/api/search")
def search_stock(q: str = Query(...)):
    return fetch_ticker_data(q)

@app.get("/api/news")
def get_news(q: str = Query(...)):
    news_items = fetch_ticker_news(q)
    return {"data": news_items}

@app.get("/api/predict/{symbol}")
def predict_stock(symbol: str):
    try:
        ticker = yf.Ticker(symbol)
        price = ticker.fast_info.get("lastPrice", 100.0)
    except:
        price = 100.0 # Mock fallback
        
    return run_expert_prediction(symbol, price)

@app.get("/")
def read_root():
    return {"message": "Portfolio API Running"}
