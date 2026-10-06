'use client';
import { useState, useEffect } from 'react';
import { PieChart, Pie, Cell, Tooltip, ResponsiveContainer } from 'recharts';

export default function AssetAllocationChart({ data }: { data: any[] }) {
  const COLORS = ['#4f46e5', '#10b981', '#0ea5e9', '#f59e0b', '#ec4899', '#8b5cf6'];
  const [isMounted, setIsMounted] = useState(false);

  useEffect(() => {
    setIsMounted(true);
  }, []);

  if (!isMounted) return null;

  return (
    <div className="w-full h-full min-h-[250px]">
      <ResponsiveContainer width="100%" height="100%">
        <PieChart>
          <Pie
            data={data.length > 0 ? data : [{ symbol: 'Empty', value: 1 }]}
            innerRadius="70%"
            outerRadius="90%"
            paddingAngle={5}
            dataKey="value"
            nameKey="symbol"
            stroke="none"
          >
            {data.length > 0 ? (
              data.map((entry, index) => (
                <Cell key={`cell-${index}`} fill={COLORS[index % COLORS.length]} />
              ))
            ) : (
              <Cell fill="#cbd5e1" />
            )}
          </Pie>
          <Tooltip 
            formatter={(value: number) => `$${value.toLocaleString(undefined, {minimumFractionDigits: 2, maximumFractionDigits: 2})}`}
            contentStyle={{ backgroundColor: 'rgba(0,0,0,0.8)', borderRadius: '8px', border: 'none', color: '#fff' }}
          />
        </PieChart>
      </ResponsiveContainer>
    </div>
  );
}
