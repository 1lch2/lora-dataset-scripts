import { useEffect, useRef, useState } from 'react';
import formStyles from '../../../../components/FormControls/styles.module.css';
import type { AccountChange } from '../../types';
import type { AccountDialogProps } from './types';
import styles from './styles.module.css';

export function AccountDialog({ section, state, running, onClose, onChange, onTimeout }: AccountDialogProps) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [login, setLogin] = useState('');
  const [key, setKey] = useState('');
  const [rules, setRules] = useState(state.blacklist);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const editing = section === 'blacklist';
  const { account } = state;
  useEffect(() => {
    dialog.current?.showModal();
  }, []);
  async function handleChange(change: AccountChange) {
    setBusy(true);
    setError('');
    try {
      const updated = await onChange(change);
      if (change.action === 'sync') setRules(updated.blacklist);
      else onClose();
    } catch (reason) {
      if (reason instanceof Error && 'code' in reason && reason.code === 'timeout') onTimeout();
      setError(reason instanceof Error ? reason.message : '操作失败');
    } finally {
      setBusy(false);
    }
  }
  return (
    <dialog
      className={styles.dialog + ' ' + formStyles.controls}
      ref={dialog}
      aria-labelledby='danbooru-dialog-title'
      onCancel={(event) => {
        event.preventDefault();
        if (!busy) onClose();
      }}
    >
      <form
        onSubmit={(event) => {
          event.preventDefault();
          if (editing) void handleChange({ action: 'blacklist', blacklist: rules });
          else if (!account) void handleChange({ action: 'login', login: login.trim(), apiKey: key.trim() });
        }}
      >
        <h2 id='danbooru-dialog-title'>{editing ? '全局黑名单' : 'Danbooru 账号'}</h2>
        {editing ? (
          <>
            <p>每行一条规则，同一行的标签需同时匹配。支持 - 排除、~ 任一匹配和 rating 等元标签。</p>
            <textarea
              aria-label='黑名单规则'
              rows={13}
              placeholder={'tag_a\ntag_b tag_c\nrating:e'}
              spellCheck={false}
              disabled={busy}
              value={rules}
              onChange={(e) => setRules(e.target.value)}
            />
            <p>保存后对所有浏览和下载任务生效，不会改动网站上的黑名单。</p>
            {account && (
              <div className={styles.sync}>
                <button type='button' disabled={busy} onClick={() => void handleChange({ action: 'sync' })}>
                  从账号同步
                </button>
                <span>同步会立即覆盖本地规则，可继续编辑。</span>
              </div>
            )}
          </>
        ) : account ? (
          <>
            <strong>
              {account.name} · #{account.id}
            </strong>
            <p>登录信息保存在当前浏览器。退出登录会清除凭据，保留黑名单。</p>
          </>
        ) : (
          <>
            <label>
              用户名
              <input
                required
                autoFocus
                autoComplete='off'
                disabled={busy || running}
                value={login}
                onChange={(e) => setLogin(e.target.value)}
              />
            </label>
            <label>
              API Key
              <input
                type='password'
                required
                autoComplete='off'
                disabled={busy || running}
                value={key}
                onChange={(e) => setKey(e.target.value)}
              />
            </label>
            <p>
              可在{' '}
              <a href='https://danbooru.donmai.us/profile' target='_blank' rel='noreferrer'>
                Danbooru 个人资料
              </a>{' '}
              创建只读 API Key。用户名和密钥会保存在当前浏览器，清除此网站数据后需重新登录。
            </p>
            <p>登录时会用账号黑名单覆盖本地规则一次，之后仅手动同步。</p>
          </>
        )}
        {!editing && running && <p>任务结束或停止后可切换账号。</p>}
        {error && <strong role='alert'>{error}</strong>}
        <div className={styles.actions}>
          <button type='button' disabled={busy} onClick={onClose}>
            关闭
          </button>
          {editing && (
            <button type='submit' className='primary' disabled={busy}>
              保存黑名单
            </button>
          )}
          {!editing &&
            (account ? (
              <button
                type='button'
                disabled={busy || running}
                onClick={() => void handleChange({ action: 'logout' })}
              >
                退出登录
              </button>
            ) : (
              <button
                type='submit'
                className='primary'
                disabled={busy || running || !login.trim() || !key.trim()}
              >
                {busy ? '验证中…' : '登录并同步'}
              </button>
            ))}
        </div>
      </form>
    </dialog>
  );
}
