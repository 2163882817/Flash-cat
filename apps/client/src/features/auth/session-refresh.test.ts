import {afterEach,beforeEach,expect,it,vi} from 'vitest';
const mocks=vi.hoisted(()=>({canRefresh:vi.fn(),refresh:vi.fn()}));
vi.mock('./auth-client',async importOriginal=>({
  ...await importOriginal<typeof import('./auth-client')>(),canRefreshAutomatically:mocks.canRefresh,refreshAccount:mocks.refresh,
}));
import {AuthError} from './auth-client';
import {watchSessionRefresh} from './session-refresh';

class VisibleDocument extends EventTarget {visibilityState='visible';}
let doc:VisibleDocument,win:EventTarget;
const user={id:'user-a',nickname:'冒险家'};
beforeEach(()=>{
  vi.useFakeTimers();vi.clearAllMocks();doc=new VisibleDocument();win=new EventTarget();
  vi.stubGlobal('document',doc);vi.stubGlobal('window',win);
  mocks.canRefresh.mockReturnValue(true);mocks.refresh.mockResolvedValue({user,expiresAt:'2026-11-01T00:00:00.000Z'});
});
afterEach(()=>{vi.clearAllTimers();vi.useRealTimers();vi.unstubAllGlobals();});

it('登录后轮换，后台不轮询，返回前台时恢复',async()=>{
  const update=vi.fn(),expired=vi.fn(),stop=watchSessionRefresh(update,expired);
  await vi.advanceTimersByTimeAsync(0);expect(update).toHaveBeenCalledWith(user);
  doc.visibilityState='hidden';await vi.advanceTimersByTimeAsync(15*60*1000);expect(mocks.refresh).toHaveBeenCalledTimes(1);
  doc.visibilityState='visible';doc.dispatchEvent(new Event('visibilitychange'));
  await vi.advanceTimersByTimeAsync(0);expect(mocks.refresh).toHaveBeenCalledTimes(2);expect(expired).not.toHaveBeenCalled();stop();
});

it('焦点和可见性同时变化时不重复刷新',async()=>{
  let finish!:(value:unknown)=>void;
  mocks.refresh.mockReturnValueOnce(new Promise(resolve=>{finish=resolve;}));
  const update=vi.fn(),stop=watchSessionRefresh(update,vi.fn());
  win.dispatchEvent(new Event('focus'));doc.dispatchEvent(new Event('visibilitychange'));
  await vi.advanceTimersByTimeAsync(15*60*1000);expect(mocks.refresh).toHaveBeenCalledTimes(1);
  finish({user});await vi.advanceTimersByTimeAsync(0);expect(update).toHaveBeenCalledOnce();stop();
});

it('退出或卸载后移除任务，晚到响应不能把账号重新写回',async()=>{
  let finish!:(value:unknown)=>void;
  mocks.refresh.mockReturnValueOnce(new Promise(resolve=>{finish=resolve;}));
  const update=vi.fn(),expired=vi.fn(),stop=watchSessionRefresh(update,expired);stop();
  finish({user});win.dispatchEvent(new Event('focus'));doc.dispatchEvent(new Event('visibilitychange'));
  await vi.advanceTimersByTimeAsync(30*60*1000);expect(mocks.refresh).toHaveBeenCalledTimes(1);expect(update).not.toHaveBeenCalled();expect(expired).not.toHaveBeenCalled();
});

it('401清除登录展示并停止后续刷新',async()=>{
  mocks.refresh.mockRejectedValueOnce(new AuthError(401));
  const update=vi.fn(),expired=vi.fn(),stop=watchSessionRefresh(update,expired);
  await vi.advanceTimersByTimeAsync(0);win.dispatchEvent(new Event('focus'));await vi.advanceTimersByTimeAsync(30*60*1000);
  expect(expired).toHaveBeenCalledOnce();expect(update).not.toHaveBeenCalled();expect(mocks.refresh).toHaveBeenCalledTimes(1);stop();
});

it('临时网络错误保留现有身份，下次前台周期可重试',async()=>{
  mocks.refresh.mockRejectedValueOnce(new AuthError(0));
  const update=vi.fn(),expired=vi.fn(),stop=watchSessionRefresh(update,expired);
  await vi.advanceTimersByTimeAsync(0);expect(expired).not.toHaveBeenCalled();expect(update).not.toHaveBeenCalled();
  await vi.advanceTimersByTimeAsync(15*60*1000);expect(update).toHaveBeenCalledWith(user);expect(expired).not.toHaveBeenCalled();stop();
});

it('不支持跨标签锁时保留原固定期限会话，不冒险自动轮换',async()=>{
  mocks.canRefresh.mockReturnValue(false);
  const stop=watchSessionRefresh(vi.fn(),vi.fn());win.dispatchEvent(new Event('focus'));
  await vi.advanceTimersByTimeAsync(30*60*1000);expect(mocks.refresh).not.toHaveBeenCalled();stop();
});
it('刚确认身份时可跳过挂载轮换，仍保留前台和定时刷新',async()=>{
  const update=vi.fn(),stop=watchSessionRefresh(update,vi.fn(),{immediate:false});
  await vi.advanceTimersByTimeAsync(0);expect(mocks.refresh).not.toHaveBeenCalled();
  win.dispatchEvent(new Event('focus'));await vi.advanceTimersByTimeAsync(0);expect(mocks.refresh).toHaveBeenCalledTimes(1);
  await vi.advanceTimersByTimeAsync(15*60*1000);expect(mocks.refresh).toHaveBeenCalledTimes(2);expect(update).toHaveBeenCalledTimes(2);stop();
});
