import {
  createParamDecorator,
  ExecutionContext,
  SetMetadata,
} from '@nestjs/common';
import { AuthUser } from './auth.types';

/** 标记接口为公开（跳过登录校验） */
export const IS_PUBLIC_KEY = 'isPublic';
export const Public = () => SetMetadata(IS_PUBLIC_KEY, true);

/** 声明访问该接口所需的权限码（全部满足才放行） */
export const PERMISSIONS_KEY = 'permissions';
export const RequirePermissions = (...perms: string[]) =>
  SetMetadata(PERMISSIONS_KEY, perms);

/** 声明访问该接口只需满足任一权限码即可放行 */
export const ANY_PERMISSIONS_KEY = 'anyPermissions';
export const RequireAnyPermission = (...perms: string[]) =>
  SetMetadata(ANY_PERMISSIONS_KEY, perms);

/** 取当前登录用户 */
export const CurrentUser = createParamDecorator(
  (_data: unknown, ctx: ExecutionContext): AuthUser | undefined => {
    const req = ctx.switchToHttp().getRequest();
    return req.user;
  },
);
