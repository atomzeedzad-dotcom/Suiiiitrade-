"use client";

import { motion } from "framer-motion";
import { LayoutDashboard, LineChart, Calculator, Settings, PieChart, Activity } from "lucide-react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { cn } from "@/lib/utils";

const navItems = [
  { name: "ภาพรวม (Dashboard)", href: "/", icon: LayoutDashboard },
  { name: "พอร์ตโฟลิโอ", href: "#", icon: PieChart },
  { name: "วิเคราะห์ (VI Engine)", href: "#vi", icon: Calculator },
  { name: "คาดการณ์ผลตอบแทน", href: "#predict", icon: LineChart },
  { name: "กิจกรรม", href: "#", icon: Activity },
  { name: "ตั้งค่า", href: "#", icon: Settings },
];

export default function Sidebar() {
  const pathname = usePathname();

  return (
    <aside className="fixed md:flex flex-col top-0 left-0 h-screen w-64 glass-panel border-r-0 rounded-none rounded-r-3xl py-8 px-4 hidden z-50">
      <div className="flex items-center gap-3 px-4 mb-10">
        <div className="w-8 h-8 rounded-xl bg-gradient-to-tr from-blue-500 to-purple-500 flex items-center justify-center shadow-md">
          <span className="text-white font-bold text-lg">P</span>
        </div>
        <h1 className="text-xl font-semibold tracking-tight text-foreground/90">
          พอร์ตโฟลิโอ <span className="font-light text-foreground/60">Pro</span>
        </h1>
      </div>

      <nav className="flex-1 flex flex-col gap-2">
        {navItems.map((item) => {
          const isActive = pathname === item.href;
          return (
            <Link key={item.name} href={item.href} className="relative group">
              <div
                className={cn(
                  "flex items-center gap-3 px-4 py-3 rounded-xl transition-all duration-300 ease-out",
                  isActive
                    ? "text-blue-600 dark:text-blue-400 font-medium"
                    : "text-foreground/70 hover:text-foreground hover:bg-black/5 dark:hover:bg-white/10"
                )}
              >
                <item.icon className={cn("w-5 h-5", isActive && "drop-shadow-sm")} strokeWidth={isActive ? 2.5 : 2} />
                <span>{item.name}</span>
              </div>
              {isActive && (
                <motion.div
                  layoutId="activeTab"
                  className="absolute inset-0 bg-blue-500/10 dark:bg-blue-500/20 rounded-xl -z-10 border border-blue-500/20"
                  initial={false}
                  transition={{ type: "spring", stiffness: 300, damping: 30 }}
                />
              )}
            </Link>
          );
        })}
      </nav>
      
      <div className="px-4 mt-auto">
        <div className="flex items-center gap-3 bg-black/5 dark:bg-white/5 p-3 rounded-xl border border-black/5 dark:border-white/5">
          <div className="w-10 h-10 rounded-full bg-gradient-to-r from-gray-200 to-gray-300 dark:from-gray-700 dark:to-gray-600 flex-shrink-0" />
          <div className="flex flex-col text-sm">
            <span className="font-medium">ผู้ใช้งาน (User)</span>
            <span className="text-foreground/50 text-xs">Premium Member</span>
          </div>
        </div>
      </div>
    </aside>
  );
}
