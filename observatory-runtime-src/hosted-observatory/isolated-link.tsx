import type { AnchorHTMLAttributes } from 'react';
export function Link({to,profileWorkspace:_,...props}:AnchorHTMLAttributes<HTMLAnchorElement>&{to:string;profileWorkspace?:boolean}){
  const href=to.startsWith('/')&&!to.startsWith('//')?'/app'+to:'/app/admin/';
  return <a {...props} href={href}/>;
}
