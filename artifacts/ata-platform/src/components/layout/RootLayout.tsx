import React, { useState, useEffect } from 'react';
import { Link, useLocation } from 'wouter';
import { Navbar } from './Navbar';
import { useWebSocket } from '@/hooks/use-websocket';
import { MapPin, Phone, Mail, Home, Radio, Film, Swords, Wallet, LogIn, LogOut, LayoutDashboard, ShieldCheck, ChevronUp, ArrowUpRight, Trophy } from 'lucide-react';
import { FaFacebook, FaYoutube, FaInstagram, FaWhatsapp } from 'react-icons/fa';
import { FaXTwitter, FaTiktok } from 'react-icons/fa6';
import ataLogo from '@assets/ATA_logo_1781543559550.png';
import { useAuth } from '@/lib/auth';
import { useListNotifications } from '@workspace/api-client-react';
import { useChannelStatus } from '@/hooks/use-channel-status';

// Flat top-level routes with no sub-paths — must match exactly so e.g. /live-2
// doesn't also mark /live as active via startsWith().
const EXACT_MATCH_ROUTES = new Set(['/dashboard', '/live', '/live-2', '/live-3']);

function MobileBottomNav() {
  const [location] = useLocation();
  const { isAuthenticated, logout, canAccessAdmin, canAccessFinance, user } = useAuth();
  const { ch1Live: isLive, ch2Live, ch3Live } = useChannelStatus();
  const { data: notifData } = useListNotifications({ unreadOnly: true }, {
    query: { enabled: isAuthenticated, queryKey: ['notif-mobile'], refetchInterval: 30000 }
  });
  const unreadCount = notifData?.unreadCount ?? 0;
  const scrollTop = () => window.scrollTo({ top: 0, behavior: 'instant' });

  if (isAuthenticated) {
    // Finance staff get the finance menu only — no viewer/admin menu.
    const anyLive = isLive || ch2Live || ch3Live;
    const tabs = user?.role === 'finance' ? [
      { href: '/finance/dashboard', label: 'Dashboard', icon: LayoutDashboard },
      { href: '/finance/withdrawals', label: 'Payments', icon: ArrowUpRight, badge: unreadCount },
    ] : [
      { href: '/dashboard', label: 'Dashboard', icon: LayoutDashboard, badge: unreadCount },
      ...(!anyLive ? [{ href: '/live', label: 'Livestream', icon: Radio }] : []),
      ...(isLive ? [{ href: '/live', label: 'Live', icon: Radio, pulse: true }] : []),
      ...(ch2Live ? [{ href: '/live-2', label: 'Live 2', icon: Radio, pulse: true }] : []),
      ...(ch3Live ? [{ href: '/live-3', label: 'Live 3', icon: Radio, pulse: true }] : []),
      { href: '/streams',   label: 'Streams', icon: Film },
      { href: '/tournaments', label: 'Tournaments', icon: Trophy },
      { href: '/games',     label: 'Games',   icon: Swords },
      { href: '/wallet',    label: 'Wallet',  icon: Wallet },
      ...(canAccessFinance ? [{ href: '/finance/dashboard', label: 'Finance', icon: ArrowUpRight }] : []),
      ...(canAccessAdmin ? [{ href: '/admin', label: 'Admin', icon: ShieldCheck }] : []),
    ];

    return (
      <nav className="md:hidden fixed bottom-0 inset-x-0 z-50 bg-slate-950/95 backdrop-blur border-t border-slate-800 safe-area-bottom">
        <div className="flex items-stretch justify-around h-16 overflow-x-auto no-scrollbar">
          {tabs.map(({ href, label, icon: Icon, pulse, badge }) => {
            const active = EXACT_MATCH_ROUTES.has(href) ? location === href : location.startsWith(href);
            return (
              <Link key={href} href={href} onClick={scrollTop}>
                <div className={`flex shrink-0 flex-col items-center justify-center gap-0.5 h-full px-1 min-w-[44px] transition-all duration-150 active:scale-90 ${active ? 'text-teal-400' : 'text-slate-500'}`}>
                  <div className="relative">
                    <Icon className="h-5 w-5" />
                    {pulse && <span className="absolute -top-0.5 -right-0.5 h-1.5 w-1.5 rounded-full bg-red-500 animate-pulse" />}
                    {badge != null && badge > 0 && (
                      <span className="absolute -top-1 -right-1.5 min-w-[14px] h-3.5 px-0.5 rounded-full bg-amber-500 text-[8px] font-bold text-slate-950 flex items-center justify-center leading-none">
                        {badge > 9 ? '9+' : badge}
                      </span>
                    )}
                  </div>
                  <span className="text-[9px] font-semibold tracking-wide leading-none">{label}</span>
                  <span className={`mt-0.5 h-0.5 w-4 rounded-full transition-all duration-200 ${active ? 'bg-teal-400 opacity-100' : 'opacity-0'}`} />
                </div>
              </Link>
            );
          })}
          <button
            onClick={() => { scrollTop(); logout(); }}
            className="flex shrink-0 flex-col items-center justify-center gap-0.5 h-full px-1 min-w-[44px] text-slate-500 active:text-red-400 active:scale-90 transition-all duration-150"
          >
            <LogOut className="h-5 w-5" />
            <span className="text-[9px] font-semibold tracking-wide leading-none">Logout</span>
          </button>
        </div>
      </nav>
    );
  }

  const anyGuestLive = isLive || ch2Live || ch3Live;
  const guestTabs = [
    { href: '/',        label: 'Home',    icon: Home },
    ...(!anyGuestLive ? [{ href: '/live', label: 'Livestream', icon: Radio }] : []),
    ...(isLive ? [{ href: '/live', label: 'Live', icon: Radio, pulse: true }] : []),
    ...(ch2Live ? [{ href: '/live-2', label: 'Live 2', icon: Radio, pulse: true }] : []),
    ...(ch3Live ? [{ href: '/live-3', label: 'Live 3', icon: Radio, pulse: true }] : []),
    { href: '/streams', label: 'Streams', icon: Film },
    { href: '/tournaments', label: 'Tournaments', icon: Trophy },
  ];

  return (
    <nav className="md:hidden fixed bottom-0 inset-x-0 z-50 bg-slate-950/95 backdrop-blur border-t border-slate-800 safe-area-bottom">
      <div className="flex items-stretch justify-around h-16 overflow-x-auto no-scrollbar">
        {guestTabs.map(({ href, label, icon: Icon, pulse }) => {
          const active = (href === '/' || EXACT_MATCH_ROUTES.has(href)) ? location === href : location.startsWith(href);
          return (
            <Link key={href} href={href} onClick={scrollTop}>
              <div className={`flex shrink-0 flex-col items-center justify-center gap-0.5 h-full px-2 min-w-[48px] transition-all duration-150 active:scale-90 ${active ? 'text-teal-400' : 'text-slate-500'}`}>
                <div className="relative">
                  <Icon className="h-5 w-5" />
                  {pulse && <span className="absolute -top-0.5 -right-0.5 h-1.5 w-1.5 rounded-full bg-red-500 animate-pulse" />}
                </div>
                <span className="text-[9px] font-semibold tracking-wide leading-none">{label}</span>
                <span className={`mt-0.5 h-0.5 w-4 rounded-full transition-all duration-200 ${active ? 'bg-teal-400 opacity-100' : 'opacity-0'}`} />
              </div>
            </Link>
          );
        })}
        <Link href="/login" onClick={scrollTop}>
          <div className={`flex shrink-0 flex-col items-center justify-center gap-0.5 h-full px-2 min-w-[48px] transition-all duration-150 active:scale-90 ${location === '/login' ? 'text-teal-400' : 'text-slate-500'}`}>
            <LogIn className="h-5 w-5" />
            <span className="text-[9px] font-semibold tracking-wide leading-none">Login</span>
            <span className={`mt-0.5 h-0.5 w-4 rounded-full transition-all duration-200 ${location === '/login' ? 'bg-teal-400 opacity-100' : 'opacity-0'}`} />
          </div>
        </Link>
      </div>
    </nav>
  );
}

const NOINDEX_PREFIXES = [
  '/admin', '/finance', '/dashboard', '/wallet',
  '/transactions', '/notifications', '/bets', '/set-password',
];

function useRouteRobots() {
  const [location] = useLocation();
  useEffect(() => {
    const isPrivate = NOINDEX_PREFIXES.some(
      (p) => location === p || location.startsWith(p + '/')
    );
    if (isPrivate) {
      let el = document.querySelector<HTMLMetaElement>('meta[name="robots"]');
      if (!el) {
        el = document.createElement('meta');
        el.setAttribute('name', 'robots');
        document.head.appendChild(el);
      }
      el.setAttribute('content', 'noindex, nofollow');
    }
  }, [location]);
}

export function RootLayout({ children }: { children: React.ReactNode }) {
  useWebSocket();
  useRouteRobots();
  const [location] = useLocation();
  // App-only public pages (/app*) are standalone — no website chrome.
  const isAppPage = location.startsWith('/app');
  const [showScrollTop, setShowScrollTop] = useState(false);

  useEffect(() => {
    const onScroll = () => setShowScrollTop(window.scrollY > 350);
    window.addEventListener('scroll', onScroll, { passive: true });
    return () => window.removeEventListener('scroll', onScroll);
  }, []);

  return (
    <div className="relative flex min-h-[100dvh] flex-col bg-background text-foreground">
      {!isAppPage && <Navbar />}
      <main className={isAppPage ? 'flex-1 w-full' : 'flex-1 w-full max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-8 pb-24 md:pb-8'}>
        <div key={location} className="page-enter">
          {children}
        </div>
      </main>
      {!isAppPage && <MobileBottomNav />}
      <button
        onClick={() => window.scrollTo({ top: 0, behavior: 'smooth' })}
        aria-label="Scroll to top"
        className={`fixed bottom-24 right-4 md:bottom-6 z-40 h-10 w-10 rounded-full bg-teal-500 text-slate-950 shadow-lg shadow-teal-500/20 flex items-center justify-center hover:bg-teal-400 active:scale-95 transition-all duration-300 ${showScrollTop ? 'opacity-100 translate-y-0' : 'opacity-0 translate-y-4 pointer-events-none'}`}
      >
        <ChevronUp className="h-5 w-5" />
      </button>
      {!isAppPage && <footer className={`mb-16 md:mb-0 mt-16 border-t border-border/40 bg-primary/30 ${location === '/' ? '' : 'hidden md:block'}`}>
        <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-12">
          <div className="grid grid-cols-1 md:grid-cols-4 gap-10">
            {/* Brand */}
            <div className="text-center md:text-left">
              <p className="text-sm text-slate-400 leading-relaxed">
                ATA produces, and promotes sporting events in Africa. We bring live sporting events to our sports' fans. We are one of Africa's largest online streaming providers of sports programming; streaming virtually every major sports event on the continent.
              </p>
            </div>

            {/* General Contact */}
            <div className="text-center md:text-left">
              <h3 className="text-sm font-semibold text-white uppercase tracking-wider mb-4">General Contact</h3>
              <ul className="space-y-3 text-sm text-slate-400">
                <li className="flex items-start gap-2 justify-center md:justify-start">
                  <MapPin className="h-4 w-4 text-teal-500 mt-0.5 shrink-0" />
                  <span>Nsambya, Kampala, Uganda</span>
                </li>
                <li className="flex items-center gap-2 justify-center md:justify-start">
                  <Phone className="h-4 w-4 text-teal-500 shrink-0" />
                  <a href="tel:+256788663317" className="hover:text-teal-400 transition-colors">+256 788 663 317</a>
                </li>
                <li className="flex items-center gap-2 justify-center md:justify-start">
                  <Phone className="h-4 w-4 text-teal-500 shrink-0" />
                  <a href="tel:+256705663317" className="hover:text-teal-400 transition-colors">+256 705 663 317</a>
                </li>
                <li className="flex items-center gap-2 justify-center md:justify-start">
                  <Mail className="h-4 w-4 text-teal-500 shrink-0" />
                  <a href="mailto:info@atasportslive.com" className="hover:text-teal-400 transition-colors">info@atasportslive.com</a>
                </li>
              </ul>
            </div>

            {/* Account Opening + Players & Athletes */}
            <div className="text-center md:text-left">
              <h3 className="text-sm font-semibold text-white uppercase tracking-wider mb-4">Account Opening</h3>
              <ul className="space-y-3 text-sm text-slate-400">
                <li className="flex items-center gap-2 justify-center md:justify-start">
                  <Phone className="h-4 w-4 text-amber-500 shrink-0" />
                  <a href="tel:+256759275456" className="hover:text-amber-400 transition-colors">+256 759 275 456</a>
                </li>
                <li className="flex items-center gap-2 justify-center md:justify-start">
                  <Mail className="h-4 w-4 text-amber-500 shrink-0" />
                  <a href="mailto:joel@atasportslive.com" className="hover:text-amber-400 transition-colors">joel@atasportslive.com</a>
                </li>
              </ul>
              <div className="mt-5 pt-4 border-t border-slate-800">
                <h4 className="text-xs font-semibold text-white uppercase tracking-wider mb-3">Players &amp; Athletes</h4>
                <ul className="space-y-3 text-sm text-slate-400">
                  <li className="flex items-center gap-2 justify-center md:justify-start">
                    <Mail className="h-4 w-4 text-teal-500 shrink-0" />
                    <a href="mailto:paul@atasportslive.com" className="hover:text-teal-400 transition-colors">paul@atasportslive.com</a>
                  </li>
                </ul>
              </div>
            </div>

            {/* Join the Community — ATA Sports Live */}
            <div className="text-center md:text-left">
              <h3 className="text-sm font-semibold text-white uppercase tracking-wider mb-4">Join the Community</h3>
              <p className="text-xs text-slate-500 uppercase tracking-wider mb-3">ATA Sports Live</p>
              <div className="flex items-center gap-2 flex-wrap justify-center md:justify-start">
                <a
                  href="https://www.facebook.com/profile.php?id=61567116955397"
                  target="_blank" rel="noopener noreferrer"
                  aria-label="ATA Sports Live on Facebook"
                  className="flex items-center justify-center h-8 w-8 rounded-full bg-slate-800 text-slate-400 hover:bg-blue-600 hover:text-white transition-all duration-200"
                >
                  <FaFacebook className="h-4 w-4" />
                </a>
                <a
                  href="https://www.youtube.com/channel/UCCMb9rG7jg6g8ClKR-yBYWQ"
                  target="_blank" rel="noopener noreferrer"
                  aria-label="ATA Sports Live on YouTube"
                  className="flex items-center justify-center h-8 w-8 rounded-full bg-slate-800 text-slate-400 hover:bg-red-600 hover:text-white transition-all duration-200"
                >
                  <FaYoutube className="h-4 w-4" />
                </a>
                <a
                  href="https://www.instagram.com/atasportslive/"
                  target="_blank" rel="noopener noreferrer"
                  aria-label="ATA Sports Live on Instagram"
                  className="flex items-center justify-center h-8 w-8 rounded-full bg-slate-800 text-slate-400 hover:bg-pink-600 hover:text-white transition-all duration-200"
                >
                  <FaInstagram className="h-4 w-4" />
                </a>
                <a
                  href="https://x.com/atasportslive"
                  target="_blank" rel="noopener noreferrer"
                  aria-label="ATA Sports Live on X"
                  className="flex items-center justify-center h-8 w-8 rounded-full bg-slate-800 text-slate-400 hover:bg-black hover:text-white transition-all duration-200"
                >
                  <FaXTwitter className="h-4 w-4" />
                </a>
                <a
                  href="https://www.tiktok.com/@atasportslive"
                  target="_blank" rel="noopener noreferrer"
                  aria-label="ATA Sports Live on TikTok"
                  className="flex items-center justify-center h-8 w-8 rounded-full bg-slate-800 text-slate-400 hover:bg-slate-600 hover:text-white transition-all duration-200"
                >
                  <FaTiktok className="h-4 w-4" />
                </a>
                <a
                  href="https://chat.whatsapp.com/DZG2W4CYsVR2owg5IhupAz?s=cl&p=a&ilr=1&amv=3"
                  target="_blank" rel="noopener noreferrer"
                  aria-label="ATA Sports Live on WhatsApp"
                  className="flex items-center justify-center h-8 w-8 rounded-full bg-slate-800 text-slate-400 hover:bg-green-600 hover:text-white transition-all duration-200"
                >
                  <FaWhatsapp className="h-4 w-4" />
                </a>
              </div>
              {/* Download App */}
              <div className="mt-4 flex flex-col items-center md:items-start gap-1">
                <p className="text-xs text-slate-400">Download the ATA Official App</p>
                <a
                  href="/ata-live.apk"
                  download="ata-live.apk"
                  aria-label="Download ATA Live on Android"
                >
                  <img
                    src="https://play.google.com/intl/en_us/badges/static/images/badges/en_badge_web_generic.png"
                    alt="Get it on Google Play"
                    className="h-12 w-auto"
                  />
                </a>
              </div>
            </div>
          </div>

          {/* Floating Partners Band */}
          <div className="mt-10 rounded-xl border border-slate-700/60 bg-slate-800/50 backdrop-blur-sm px-6 py-5">
            <p className="text-xs font-semibold text-slate-500 uppercase tracking-wider mb-4 text-center">Our Partners</p>
            <div className="flex flex-col sm:flex-row gap-6 justify-center items-center">
              {/* Uganda Boxing Federation */}
              <div className="flex flex-col items-center gap-2 min-w-[160px]">
                <p className="text-xs font-medium text-slate-300">Uganda Boxing Federation</p>
                <div className="flex items-center gap-2">
                  <a href="https://x.com/BoxingUganda" target="_blank" rel="noopener noreferrer" aria-label="UBF on X"
                    className="flex items-center justify-center h-8 w-8 rounded-full bg-slate-700 text-slate-400 hover:bg-black hover:text-white transition-all duration-200">
                    <FaXTwitter className="h-4 w-4" />
                  </a>
                  <a href="https://www.instagram.com/ugandaboxingfederation/" target="_blank" rel="noopener noreferrer" aria-label="UBF on Instagram"
                    className="flex items-center justify-center h-8 w-8 rounded-full bg-slate-700 text-slate-400 hover:bg-pink-600 hover:text-white transition-all duration-200">
                    <FaInstagram className="h-4 w-4" />
                  </a>
                  <a href="https://www.tiktok.com/@boxinguganda" target="_blank" rel="noopener noreferrer" aria-label="UBF on TikTok"
                    className="flex items-center justify-center h-8 w-8 rounded-full bg-slate-700 text-slate-400 hover:bg-slate-500 hover:text-white transition-all duration-200">
                    <FaTiktok className="h-4 w-4" />
                  </a>
                </div>
              </div>

              <div className="hidden sm:block h-10 w-px bg-slate-700" />

              {/* Uganda Boxing Champions League */}
              <div className="flex flex-col items-center gap-2 min-w-[200px]">
                <p className="text-xs font-medium text-slate-300">Uganda Boxing Champions League</p>
                <div className="flex items-center gap-2">
                  <a href="https://www.instagram.com/ugandaboxingchampionsleague/" target="_blank" rel="noopener noreferrer" aria-label="UBCL on Instagram"
                    className="flex items-center justify-center h-8 w-8 rounded-full bg-slate-700 text-slate-400 hover:bg-pink-600 hover:text-white transition-all duration-200">
                    <FaInstagram className="h-4 w-4" />
                  </a>
                  <a href="https://x.com/UBCL_Boxing" target="_blank" rel="noopener noreferrer" aria-label="UBCL on X"
                    className="flex items-center justify-center h-8 w-8 rounded-full bg-slate-700 text-slate-400 hover:bg-black hover:text-white transition-all duration-200">
                    <FaXTwitter className="h-4 w-4" />
                  </a>
                </div>
              </div>
            </div>
          </div>

          {/* Policy Links + Copyright */}
          <div className="mt-10 pt-4 border-t border-slate-800 flex flex-wrap gap-x-4 gap-y-1 justify-center items-center text-xs text-slate-500 text-center">
            <Link href="/tournaments" className="hover:text-slate-300 transition-colors">Tournament</Link>
            <Link href="/terms" className="hover:text-slate-300 transition-colors">Terms and Conditions</Link>
            <Link href="/privacy-policy" className="hover:text-slate-300 transition-colors">Privacy Policy</Link>
            <Link href="/refund-policy" className="hover:text-slate-300 transition-colors">Refund Policy</Link>
            <span className="text-slate-700">·</span>
            <span>&copy; {new Date().getFullYear()} ATA Sports Live. All rights reserved.</span>
          </div>
        </div>
      </footer>}
    </div>
  );
}
