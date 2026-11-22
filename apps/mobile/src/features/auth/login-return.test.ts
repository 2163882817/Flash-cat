import {expect,it} from 'vitest';
import {loginUrlForTarget,loginUrlFromLocation,policyUrlWithReturn,readLoginReturn,safeLoginReturn} from './login-return';

it.each(['/create','/me/posts','/settings/deletion','/settings/deletion?mode=restore','/settings/blocks','/me/records','/local/posts/legacy-guest-post','/local/lumis/fire','/','/search?q=%E7%8C%AB%E9%B2%A8&type=pet#results','/posts/post-1','/lumis/fire','/lineups/lineup-1','/recruitments/team-1','/me?tab=saved','/local/me','/users/123e4567-e89b-42d3-a456-426614174099'])('恢复已接入的站内任务 %s',target=>{
  expect(safeLoginReturn(target)).toBe(target);
  const login=loginUrlForTarget(target),params=new URLSearchParams(login.split('?')[1]);
  expect(readLoginReturn(params)).toBe(target);
});

it.each(['/settings/devices','/settings/devices?view=active#devices-title','/local/users/123e4567-e89b-42d3-a456-426614174099',undefined,null,'','https://evil.example','http://localhost:4002','//evil.example','///evil.example','javascript:alert(1)','data:text/html,test','/\\evil.example','/\tevil.example','/search%0d%0a','/%2f%2fevil.example','/%5cevil.example','/%252f%252fevil.example','/other/../search','/other/%2e%2e/search','/posts/%ZZ','/login','/login?returnTo=%2Fsearch','/auth-policy?document=terms','/api/v1/auth/logout','/assets/index.js','/admin','/not-implemented','/settings/account','/search?q='+ 'a'.repeat(2048)])('拒绝外跳、循环和未接入目标 %#',target=>{
  expect(safeLoginReturn(target)).toBeNull();expect(loginUrlForTarget(target)).toBe('/login');
});

it('重复returnTo拒绝歧义，目标缺失时不自动使用不可信参数',()=>{
  expect(readLoginReturn(new URLSearchParams('returnTo=%2Fsearch&returnTo=https%3A%2F%2Fevil.example'))).toBeNull();
  expect(readLoginReturn(new URLSearchParams('next=https%3A%2F%2Fevil.example'))).toBeNull();
});

it('保留当前路径、过滤条件与锚点，登录/协议页不会嵌套登录目标',()=>{
  const path={pathname:'/search',search:'?q=%E5%B0%8F%E7%81%AB%E5%96%B5&type=pet',hash:'#results'};
  const login=loginUrlFromLocation(path),params=new URLSearchParams(login.split('?')[1]);
  expect(readLoginReturn(params)).toBe(path.pathname+path.search+path.hash);
  expect(loginUrlFromLocation({pathname:'/login',search:login.slice('/login'.length),hash:''})).toBe(login);
  expect(loginUrlFromLocation({pathname:'/auth-policy',search:'?document=terms&'+params.toString(),hash:''})).toBe(login);
});

it('本地协议往返保留任务，外部正式协议链接不携带任务地址',()=>{
  const target='/me?tab=saved#saved';
  const local=policyUrlWithReturn('/auth-policy?document=privacy',target);
  expect(new URLSearchParams(local.split('?')[1]).get('document')).toBe('privacy');
  expect(readLoginReturn(new URLSearchParams(local.split('?')[1]))).toBe(target);
  expect(policyUrlWithReturn('https://policy.example/privacy',target)).toBe('https://policy.example/privacy');
  expect(policyUrlWithReturn('/auth-policy?document=privacy',null)).toBe('/auth-policy?document=privacy');
});
