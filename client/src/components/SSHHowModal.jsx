import { useState } from 'react'
import { t, tx } from '../i18n/index.js'

function CopyBlock({ label, text }) {
  const [copied, setCopied] = useState(false)
  function copy() {
    if (navigator.clipboard && window.isSecureContext) {
      navigator.clipboard.writeText(text)
    } else {
      const el = document.createElement('textarea')
      el.value = text
      el.style.cssText = 'position:fixed;opacity:0'
      document.body.appendChild(el)
      el.focus()
      el.select()
      document.execCommand('copy')
      document.body.removeChild(el)
    }
    setCopied(true)
    setTimeout(() => setCopied(false), 2000)
  }
  return (
    <div className="space-y-1">
      {label && <div className="text-[10px] text-white/50 uppercase tracking-wider font-medium">{label}</div>}
      <div className="relative group">
        <pre className="bg-base-950 border border-border rounded-lg px-4 py-3 font-mono text-xs text-white/80 overflow-x-auto whitespace-pre-wrap">{text}</pre>
        <button onClick={copy}
          className={`absolute top-2 right-2 text-[10px] px-2 py-0.5 rounded border transition-all ${
            copied ? 'bg-success/10 border-success/40 text-success' : 'bg-base-700 border-border text-muted opacity-0 group-hover:opacity-100 hover:text-white'
          }`}>
          {copied ? t('✓ Copied') : t('⎘ Copy')}
        </button>
      </div>
    </div>
  )
}

function Tab({ label, active, onClick }) {
  return (
    <button onClick={onClick}
      className={`px-4 py-2 text-xs font-medium border-b-2 transition-colors ${active ? 'border-accent text-white' : 'border-transparent text-muted hover:text-white'}`}>
      {label}
    </button>
  )
}

export function SSHKeyHowModal({ onClose }) {
  const [tab, setTab] = useState('a')

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4"
      style={{ background: 'rgba(8,8,10,0.88)', backdropFilter: 'blur(8px)' }}
      onClick={e => e.target === e.currentTarget && onClose()}>
      <div className="slide-up w-full max-w-xl card border-border flex flex-col max-h-[85vh]">
        <div className="flex items-center justify-between px-5 py-4 border-b border-border shrink-0">
          <h3 className="text-white font-semibold text-sm">{t('How to set up SSH access')}</h3>
          <button onClick={onClose} className="text-muted hover:text-white transition-colors">✕</button>
        </div>

        <div className="flex border-b border-border shrink-0 overflow-x-auto">
          <Tab label={t('Option A — Dedicated user')} active={tab === 'a'} onClick={() => setTab('a')} />
          <Tab label={t('Option B — Root')} active={tab === 'b'} onClick={() => setTab('b')} />
          <Tab label={t('Option C — Password')} active={tab === 'c'} onClick={() => setTab('c')} />
        </div>

        <div className="flex-1 overflow-y-auto p-5 space-y-4 font-sans">
          {tab === 'a' && (
            <>
              <p className="text-xs text-muted">{tx('Create a dedicated user with passwordless sudo, so Hive does not log in as root. All commands run on the {strong} — open the Shell tab in Proxmox web UI or {code}.', { strong: <strong className="text-white">{t('Proxmox host as root')}</strong>, code: <code className="font-mono text-white/70">ssh root@PROXMOX-IP</code> })}</p>

              <CopyBlock
                label={t('Step 1 — Create user + sudo access')}
                text={`apt install sudo -y\nadduser pvehive --disabled-password --gecos ""\nprintf 'Defaults:pvehive !requiretty\\npvehive ALL=(ALL) NOPASSWD: ALL\\n' > /etc/sudoers.d/pvehive\nchmod 440 /etc/sudoers.d/pvehive`}
              />

              <CopyBlock
                label={t('Step 2 — Generate & install SSH key')}
                text={`ssh-keygen -t ed25519 -f ~/.ssh/pvehive -N ""\nmkdir -p /home/pvehive/.ssh\ncat ~/.ssh/pvehive.pub >> /home/pvehive/.ssh/authorized_keys\nchmod 700 /home/pvehive/.ssh && chmod 600 /home/pvehive/.ssh/authorized_keys\nchown -R pvehive:pvehive /home/pvehive/.ssh\nssh -i ~/.ssh/pvehive -o BatchMode=yes -o StrictHostKeyChecking=accept-new pvehive@localhost echo "Login OK"`}
              />

              <CopyBlock
                label={t('Step 3 — Get private key (copy output → paste in field)')}
                text="cat ~/.ssh/pvehive"
              />

              <div className="p-3 rounded-lg bg-base-800 border border-border text-[10px] text-muted space-y-1">
                <div>{tx('→ Username: {span}', { span: <span className="font-mono text-white">pvehive</span> })}</div>
                <div>→ <span className="text-yellow-400 font-semibold">-N ""</span> {t('= no passphrase — required, passphrases are not supported')}</div>
                <div>{tx('→ Paste the {span} ({span2}), not the {span3} file', { span: <span className="text-white">{t('private key')}</span>, span2: <span className="font-mono">~/.ssh/pvehive</span>, span3: <span className="font-mono">.pub</span> })}</div>
              </div>
            </>
          )}

          {tab === 'b' && (
            <>
              <p className="text-xs text-muted">{tx('Use the existing root user — no extra user needed. All commands run on the {strong}.', { strong: <strong className="text-white">{t('Proxmox host as root')}</strong> })}</p>

              <CopyBlock
                label={t('Step 1 — Allow root SSH key login')}
                text={`sed -i 's/^#*PermitRootLogin.*/PermitRootLogin prohibit-password/' /etc/ssh/sshd_config\nsystemctl reload sshd`}
              />

              <CopyBlock
                label={t('Step 2 — Generate & install SSH key')}
                text={`ssh-keygen -t ed25519 -f ~/.ssh/pvehive -N ""\ncat ~/.ssh/pvehive.pub >> ~/.ssh/authorized_keys\nchmod 600 ~/.ssh/authorized_keys\nssh -i ~/.ssh/pvehive -o BatchMode=yes -o StrictHostKeyChecking=accept-new root@localhost echo "Login OK"`}
              />

              <CopyBlock
                label={t('Step 3 — Get private key (copy output → paste in field)')}
                text="cat ~/.ssh/pvehive"
              />

              <div className="p-3 rounded-lg bg-base-800 border border-border text-[10px] text-muted space-y-1">
                <div>{tx('→ Username: {span}', { span: <span className="font-mono text-white">root</span> })}</div>
                <div>→ <span className="text-yellow-400 font-semibold">-N ""</span> {t('= no passphrase — required')}</div>
                <div>{tx('→ Paste the {span} ({span2}), not the {span3} file', { span: <span className="text-white">{t('private key')}</span>, span2: <span className="font-mono">~/.ssh/pvehive</span>, span3: <span className="font-mono">.pub</span> })}</div>
              </div>
            </>
          )}

          {tab === 'c' && (
            <>
              <p className="text-xs text-muted">{tx('Use password authentication instead of SSH keys. Less secure — SSH keys are preferred. Commands run on the {strong}.', { strong: <strong className="text-white">{t('Proxmox host as root')}</strong> })}</p>

              <CopyBlock
                label={t('Step 1 — Create user with password')}
                text={`apt install sudo -y\nadduser pvehive --gecos ""\nprintf 'Defaults:pvehive !requiretty\\npvehive ALL=(ALL) NOPASSWD: ALL\\n' > /etc/sudoers.d/pvehive\nchmod 440 /etc/sudoers.d/pvehive\npasswd pvehive`}
              />

              <CopyBlock
                label={t('Step 2 — Enable password authentication')}
                text={`sed -i 's/^#*PasswordAuthentication.*/PasswordAuthentication yes/' /etc/ssh/sshd_config\nsystemctl reload sshd`}
              />

              <div className="p-3 rounded-lg bg-warning/5 border border-warning/20 text-[10px] text-warning/70 space-y-1">
                <div>{tx('→ Username: {span}', { span: <span className="font-mono text-white">pvehive</span> })}</div>
                <div>{tx('→ Select {span} in the auth toggle and enter the password set with {span2}', { span: <span className="text-white">{t('Password')}</span>, span2: <span className="font-mono">passwd</span> })}</div>
                <div>{t('⚠ Password auth is less secure — switch to SSH keys when possible')}</div>
              </div>
            </>
          )}
        </div>

        <div className="px-5 py-4 border-t border-border shrink-0">
          <button onClick={onClose} className="btn-primary w-full justify-center">{t('Got it')}</button>
        </div>
      </div>
    </div>
  )
}

export function SSHHowButton({ className = '' }) {
  const [open, setOpen] = useState(false)
  return (
    <>
      <button
        onClick={() => setOpen(true)}
        className={`text-xs text-accent/70 hover:text-accent underline transition-colors ${className}`}>
        {t('How?')}
      </button>
      {open && <SSHKeyHowModal onClose={() => setOpen(false)} />}
    </>
  )
}
