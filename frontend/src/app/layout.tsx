import type { Metadata } from "next";
import "./globals.css";
import Sidebar from "@/components/Sidebar";

export const metadata: Metadata = {
  title: "ระบบจัดการพอร์ตโฟลิโอส่วนบุคคล (Portfolio Management)",
  description: "จัดการพอร์ตโฟลิโอแบบเรียลไทม์ พร้อมการคาดการณ์และวิเคราะห์ Value Investing",
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html lang="th">
      <body className="mac-bg min-h-screen text-foreground antialiased flex selection:bg-blue-500/30">
        <Sidebar />
        <main className="flex-1 p-6 lg:p-10 ml-0 md:ml-64 overflow-y-auto h-screen">
          <div className="max-w-7xl mx-auto space-y-6">
            {children}
          </div>
        </main>
      </body>
    </html>
  );
}
