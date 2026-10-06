# Vercel Deployment Script for Portfolio App
Write-Host "🚀 Starting Vercel Deployment for Portfolio App..." -ForegroundColor Cyan

# Check if Vercel CLI is installed
if (!(Get-Command "vercel" -ErrorAction SilentlyContinue)) {
    Write-Host "Vercel CLI not found. Installing globally via npm..." -ForegroundColor Yellow
    npm install -g vercel
}

Write-Host "✅ Vercel CLI is ready." -ForegroundColor Green
Write-Host "Logging in to Vercel (if not already logged in)..."
vercel login

Write-Host "Deploying to Vercel (Production Mode)..." -ForegroundColor Magenta
vercel --prod

Write-Host "✅ Deployment Complete! Your Luxury SPA is live." -ForegroundColor Green
