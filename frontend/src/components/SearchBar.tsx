"use client";

import { useState } from "react";
import { Search, Loader2 } from "lucide-react";
import { motion, AnimatePresence } from "framer-motion";

interface SearchBarProps {
  onSearch: (symbol: string) => void;
  loading: boolean;
}

export default function SearchBar({ onSearch, loading }: SearchBarProps) {
  const [query, setQuery] = useState("");
  const [isFocused, setIsFocused] = useState(false);

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (query.trim()) {
      onSearch(query.trim().toUpperCase());
      setQuery("");
    }
  };

  return (
    <div className="relative w-full max-w-2xl mx-auto mb-8 z-40">
      <form onSubmit={handleSubmit} className="relative">
        <motion.div
          animate={{ scale: isFocused ? 1.02 : 1 }}
          transition={{ type: "spring", stiffness: 300, damping: 20 }}
          className="relative flex items-center w-full glass-panel overflow-hidden border-2 transition-colors duration-300"
          style={{ borderColor: isFocused ? "rgba(59, 130, 246, 0.5)" : "transparent" }}
        >
          <div className="pl-4 pr-2 text-foreground/50">
            {loading ? <Loader2 className="w-5 h-5 animate-spin text-blue-500" /> : <Search className="w-5 h-5" />}
          </div>
          <input
            type="text"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            onFocus={() => setIsFocused(true)}
            onBlur={() => setIsFocused(false)}
            placeholder="ค้นหาหุ้นหรือกองทุนรวม (เช่น NVDA, AAPL, SPY)..."
            className="w-full bg-transparent border-none outline-none py-4 pr-4 text-foreground text-lg placeholder:text-foreground/40"
          />
          <AnimatePresence>
            {query && (
              <motion.button
                initial={{ opacity: 0, scale: 0.8 }}
                animate={{ opacity: 1, scale: 1 }}
                exit={{ opacity: 0, scale: 0.8 }}
                type="submit"
                className="absolute right-2 px-4 py-2 bg-blue-600 hover:bg-blue-700 text-white rounded-xl text-sm font-medium transition-colors"
              >
                ค้นหา
              </motion.button>
            )}
          </AnimatePresence>
        </motion.div>
      </form>
    </div>
  );
}
