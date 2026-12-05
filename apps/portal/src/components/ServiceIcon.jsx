import React from 'react';
import {
  UserPlus,
  ShieldCheck,
  Database,
  Laptop,
  Package,
  Mail,
  Building2,
  KeyRound,
  Sparkles,
  FileCheck,
  Layers,
  Wifi,
} from 'lucide-react';

const ICON_MAP = {
  UserPlus,
  ShieldCheck,
  Database,
  Laptop,
  Package,
  Mail,
  Building2,
  KeyRound,
  Sparkles,
  FileCheck,
  Layers,
  Wifi,
};

/**
 * Vercel / Linear restrained monochrome hairline-framed icon
 * (Zero rainbow macaron blocks — pure typographic & line precision)
 */
export default function ServiceIcon({ icon, name = '', size = 'md' }) {
  let IconComp = ICON_MAP[icon];
  if (!IconComp) {
    if (/访客|入园|行政|门禁/.test(name)) IconComp = Building2;
    else if (/入职|员工/.test(name)) IconComp = UserPlus;
    else if (/VPN|网络|安全/.test(name)) IconComp = ShieldCheck;
    else if (/权限|ERP|系统|数据库/.test(name)) IconComp = Database;
    else if (/电脑|笔记本|硬件|设备/.test(name)) IconComp = Laptop;
    else if (/软件|安装/.test(name)) IconComp = Package;
    else if (/邮箱|邮件/.test(name)) IconComp = Mail;
    else IconComp = Sparkles;
  }

  const box =
    size === 'lg'
      ? 'w-11 h-11 rounded-xl'
      : size === 'sm'
        ? 'w-8 h-8 rounded-lg'
        : 'w-9 h-9 rounded-lg';
  const ic = size === 'lg' ? 'w-5 h-5' : size === 'sm' ? 'w-3.5 h-3.5' : 'w-[18px] h-[18px]';

  return (
    <div
      className={`${box} bg-zinc-50 border border-zinc-200/90 text-zinc-700 group-hover:border-zinc-300 group-hover:text-zinc-950 flex items-center justify-center shrink-0 transition`}
    >
      <IconComp className={ic} strokeWidth={1.65} />
    </div>
  );
}
