import { JwtService } from '@nestjs/jwt';
import { Types } from 'mongoose';

import { Role } from '../../common/enums/shared.enums';
import { PASSWORD_CHANGE_TOKEN_TTL_MINUTES } from '../../config/business.constants';

// Claims of the session access JWT (cookie access_token). It carries no audience.
export interface JwtClaims {
  sub: string;
  role: Role;
  tv: number;
  sid: string;
  aud?: string | string[];
}

// ACC-07a: claims of the single-purpose token issued after a temporary-password login.
export interface PasswordChangeClaims {
  sub: string;
  tv: number;
}

export const PASSWORD_CHANGE_AUDIENCE = 'password-change';

export const signAccessToken = (
  jwtService: JwtService,
  user: { _id: Types.ObjectId; role: Role; tokenVersion: number },
  sessionId: string,
): Promise<string> => {
  const claims: JwtClaims = {
    sub: user._id.toString(),
    role: user.role,
    tv: user.tokenVersion,
    sid: sessionId,
  };
  return jwtService.signAsync(claims);
};

export const signPasswordChangeToken = (
  jwtService: JwtService,
  user: { _id: Types.ObjectId; tokenVersion: number },
): Promise<string> => {
  const claims: PasswordChangeClaims = {
    sub: user._id.toString(),
    tv: user.tokenVersion,
  };
  return jwtService.signAsync(claims, {
    audience: PASSWORD_CHANGE_AUDIENCE,
    expiresIn: PASSWORD_CHANGE_TOKEN_TTL_MINUTES * 60,
  });
};
