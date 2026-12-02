'use client';

import React from 'react';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { signOut } from 'next-auth/react';
import { LogOut } from 'lucide-react';
import { CivicLogo } from '@/components/ui/CivicLogo';
import { GeoContextSelector } from '@/components/layout/GeoContextSelector';
import { NotificationCenter } from '@/components/layout/NotificationCenter';
import { LanguageSwitcher } from '@/components/layout/LanguageSwitcher';
import { useT } from '@/lib/i18n';

interface GlobalHeaderProps {
  role?: 'CITIZEN' | 'AUTHORITY' | 'FIELD';
  className?: string;
}

export function GlobalHeader({ role = 'CITIZEN', className = '' }: GlobalHeaderProps) {
  const pathname = usePathname() || '';
  const t = useT();

  // Determine current page badge or title for subtle breadcrumb
  const getPageContext = () => {
    if (pathname.startsWith('/crew')) return 'Field Crew';
    if (pathname.includes('/citizen/dashboard')) return t('nav.citizenDashboard');
    if (pathname.includes('/citizen/report')) return t('nav.reportDefect');
    if (pathname.includes('/citizen/audit')) return t('nav.repairVerification');
    if (pathname.includes('/citizen/profile')) return t('nav.citizenProfile');
    if (pathname.includes('/citizen/settings') || pathname.includes('/settings')) return t('nav.settings');
    if (pathname.includes('/citizen/map')) return t('nav.civicAtlasMap');
    if (pathname.includes('/desk/dashboard') || pathname === '/desk') return 'Operations Queue';
    if (pathname.includes('/desk/briefing')) return 'Area Briefing';
    if (pathname.includes('/desk/map')) return 'Route Optimizer';
    if (pathname.includes('/desk/personnels')) return 'Field Personnel';
    if (pathname.includes('/claim-gap')) return t('nav.claimGapLedger');
    if (pathname.includes('/issue/')) return t('nav.issueDetails');
    return role === 'AUTHORITY' ? 'Municipal Desk' : 'Civic Ledger';
  };

  return (
    <header
      className={`w-full bg-[#FAF9F5]/90 backdrop-blur-md border-b border-[#DDDCD3] sticky top-0 z-[1100] px-4 sm:px-6 lg:px-8 py-2.5 sm:py-3 transition-colors ${className}`}
    >
      <div className="w-full flex items-center justify-between gap-3 max-w-[1400px] mx-auto">
        {/* Left Side: Mobile Logo / Desktop Section Context */}
        <div className="flex items-center gap-3 shrink-0 lg:min-w-0">
          {/* Mobile Branding: the mark alone, so the controls on the right always fit */}
          <div className="lg:hidden shrink-0">
            <Link href={role === 'AUTHORITY' ? '/desk' : '/citizen/dashboard'} aria-label="CivicPulse home">
              <CivicLogo size={34} emblemOnly />
            </Link>
          </div>

          {/* Desktop Subtitle / Breadcrumb Indicator */}
          <div className="hidden lg:flex items-center gap-2 text-xs">
            <span className="font-semibold text-[#293732]">{getPageContext()}</span>
            <span className="text-[#929B92]">•</span>
            <span className="text-[#65736B] font-mono text-[11px]">Bengaluru Municipal Grid</span>
          </div>
        </div>

        {/* Right Side: Persistent Global Utility Controls */}
        <div className="flex min-w-0 items-center justify-end gap-1.5 sm:gap-3">
          {role !== 'AUTHORITY' && <LanguageSwitcher className="shrink-0" />}
          {/* Geographical Context Selector: the one control allowed to shrink (truncates) */}
          <GeoContextSelector className="min-w-0" />

          {/* Notification Centre Bell */}
          <NotificationCenter />

          {/* Sign Out Button (Accessible on both mobile & desktop) */}
          <button
            type="button"
            onClick={() => signOut({ callbackUrl: role === 'AUTHORITY' ? '/login/staff' : '/login/citizen' })}
            title="Sign Out"
            aria-label="Sign Out"
            data-testid="global-signout-btn"
            className="inline-flex shrink-0 items-center gap-1.5 px-2.5 py-2 rounded-xl bg-white hover:bg-[#FCEBE6] border border-[#DDDCD3] hover:border-[#F5C7BD] text-xs font-medium text-[#65736B] hover:text-[#B76F60] transition-all cursor-pointer shadow-[0_1px_2px_rgba(41,55,50,0.04)]"
          >
            <LogOut className="w-3.5 h-3.5" />
            <span className="hidden sm:inline">Sign Out</span>
          </button>
        </div>
      </div>
    </header>
  );
}
