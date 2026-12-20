import type { AppStatusResponse } from '../types/tools';
import { formatMbShort } from '../lib/toolRegistry';
import { MumuLogoMark } from './MumuMascot';

interface HeaderProps {
  status: AppStatusResponse;
  hasMessages: boolean;
  theme: 'light' | 'dark';
  onResetSession: () => void;
  onOpenQuota: () => void;
  onToggleTheme: () => void;
}

export function Header({
  status,
  hasMessages,
  theme,
  onResetSession,
  onOpenQuota,
  onToggleTheme
}: HeaderProps) {
  const bytesLeft = Math.max(
    0,
    status.quota.file_bytes_max - status.quota.file_bytes_used
  );
  const isDark = theme === 'dark';
  const repoUrl =
    status.github_repo_url || 'https://github.com/fzrilsh/apa-maumu';

  return (
    <header className="app-header">
      <div className="header-inner">
        <div className="flex items-center gap-1.5 min-w-0 shrink">
          <button
            type="button"
            id="brand-reset-btn"
            onClick={onResetSession}
            className="flex items-center gap-1.5 text-left rounded-[10px] px-0.5 py-1 min-h-[44px] min-w-0"
            aria-label="Apa Mau-mu, kembali ke halaman awal"
          >
            <MumuLogoMark size={28} />
            <span
              className="font-bold tracking-tight text-[0.9375rem] sm:text-[1.0625rem] whitespace-nowrap"
              style={{ color: 'var(--ink-primary)' }}
            >
              Apa Mau-mu
            </span>
          </button>
        </div>

        <nav
          aria-label="Pengaturan dan tautan"
          className="flex items-center gap-0 sm:gap-1 shrink-0"
        >
          <button
            type="button"
            id="quota-open-btn"
            onClick={onOpenQuota}
            className="btn-secondary !px-2 sm:!px-3 !text-xs sm:!text-[0.8125rem] whitespace-nowrap shrink-0"
            aria-haspopup="dialog"
          >
            <span className="font-mono-tabular font-semibold" id="header-quota-text">
              {status.vpn_blocked ? 'VPN Aktif' : `${formatMbShort(bytesLeft)} MB`}
            </span>
            {!status.vpn_blocked && (
              <span
                id="header-quota-suffix"
                className="hidden md:inline"
                style={{ color: 'var(--ink-secondary)' }}
              >
                tersisa
              </span>
            )}
          </button>

          {hasMessages && (
            <button
              type="button"
              id="new-session-btn"
              onClick={onResetSession}
              className="btn-icon"
              aria-label="Mulai ulang dan bersihkan obrolan"
              title="Mulai ulang"
            >
              <svg
                width="19"
                height="19"
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                strokeWidth="1.9"
                strokeLinecap="round"
                strokeLinejoin="round"
                aria-hidden="true"
              >
                <path d="M3 12a9 9 0 1 0 3-6.7L3 8" />
                <path d="M3 3v5h5" />
              </svg>
            </button>
          )}

          <button
            type="button"
            id="theme-toggle-btn"
            onClick={onToggleTheme}
            className="btn-icon"
            aria-label={isDark ? 'Ganti ke mode terang' : 'Ganti ke mode gelap'}
            aria-pressed={isDark}
          >
            {isDark ? (
              <svg
                width="19"
                height="19"
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                strokeWidth="1.9"
                strokeLinecap="round"
                strokeLinejoin="round"
                aria-hidden="true"
              >
                <circle cx="12" cy="12" r="4" />
                <path d="M12 2v2M12 20v2M4.93 4.93l1.41 1.41M17.66 17.66l1.41 1.41M2 12h2M20 12h2M6.34 17.66l-1.41 1.41M19.07 4.93l-1.41 1.41" />
              </svg>
            ) : (
              <svg
                width="19"
                height="19"
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                strokeWidth="1.9"
                strokeLinecap="round"
                strokeLinejoin="round"
                aria-hidden="true"
              >
                <path d="M21 12.8A9 9 0 1 1 11.2 3a7 7 0 0 0 9.8 9.8z" />
              </svg>
            )}
          </button>

          <a
            id="github-repo-link"
            href={repoUrl}
            target="_blank"
            rel="noopener noreferrer"
            className="btn-icon"
            aria-label="Lihat repositori Apa Mau-mu di GitHub"
          >
            <svg
              width="19"
              height="19"
              viewBox="0 0 24 24"
              fill="currentColor"
              aria-hidden="true"
            >
              <path d="M12 2C6.477 2 2 6.484 2 12.017c0 4.425 2.865 8.18 6.839 9.504.5.092.682-.217.682-.483 0-.237-.008-.868-.013-1.703-2.782.605-3.369-1.343-3.369-1.343-.454-1.158-1.11-1.466-1.11-1.466-.908-.62.069-.608.069-.608 1.003.07 1.53 1.032 1.53 1.032.892 1.53 2.341 1.088 2.91.832.092-.647.35-1.088.636-1.338-2.22-.253-4.555-1.113-4.555-4.951 0-1.093.39-1.988 1.029-2.688-.103-.253-.446-1.272.098-2.65 0 0 .84-.27 2.75 1.026A9.564 9.564 0 0 1 12 6.844a9.59 9.59 0 0 1 2.504.337c1.909-1.296 2.747-1.027 2.747-1.027.546 1.379.202 2.398.1 2.651.64.7 1.028 1.595 1.028 2.688 0 3.848-2.339 4.695-4.566 4.943.359.309.678.92.678 1.855 0 1.338-.012 2.419-.012 2.747 0 .268.18.58.688.482A10.02 10.02 0 0 0 22 12.017C22 6.484 17.522 2 12 2Z" />
            </svg>
          </a>
        </nav>
      </div>
    </header>
  );
}
