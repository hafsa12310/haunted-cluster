/**
 * Guard that takes one rate-limit slot per chaos POST, keyed by client address.
 *
 * The key is `req.ip`. Express fills it from the socket, or from the rightmost
 * `X-Forwarded-For` entry when `trust proxy` is enabled, so this guard never reads
 * the header itself. A missing address maps to the shared key `unknown` (fails closed).
 * Requirements: 9.1, 9.2, 9.3, 9.9, 9.10
 */

import {
  CanActivate,
  ExecutionContext,
  HttpException,
  HttpStatus,
  Injectable,
} from '@nestjs/common';
import { ChaosRateLimitService, ChaosReservation } from './chaos-rate-limit.service';

/** Key used when the request has no client address. */
export const UNKNOWN_CLIENT_KEY = 'unknown';

/** Request property holding the reservation, read by the refund interceptor. */
export const CHAOS_RESERVATION_KEY = 'chaosRateLimitReservation';

const IPV4_MAPPED_PREFIX = '::ffff:';

/** The parts of the Express request this guard touches (express types are not installed). */
export interface ChaosGuardRequest {
  ip?: string;
  [CHAOS_RESERVATION_KEY]?: ChaosReservation;
}

/** The part of the Express response this guard touches. */
export interface ChaosGuardResponse {
  setHeader(name: string, value: string): unknown;
}

/** Normalises `req.ip` into a rate-limit key. */
export function clientKey(ip: string | undefined): string {
  if (ip === undefined || ip === '') {
    return UNKNOWN_CLIENT_KEY;
  }
  const stripped = ip.startsWith(IPV4_MAPPED_PREFIX) ? ip.slice(IPV4_MAPPED_PREFIX.length) : ip;
  return stripped === '' ? UNKNOWN_CLIENT_KEY : stripped;
}

@Injectable()
export class ChaosRateLimitGuard implements CanActivate {
  constructor(private readonly rateLimit: ChaosRateLimitService) {}

  canActivate(context: ExecutionContext): boolean {
    const http = context.switchToHttp();
    const request = http.getRequest<ChaosGuardRequest>();
    const response = http.getResponse<ChaosGuardResponse>();

    const result = this.rateLimit.reserve(clientKey(request.ip));
    if (!result.ok) {
      const seconds = result.retryAfterSeconds;
      response.setHeader('Retry-After', String(seconds));
      throw new HttpException(
        {
          message: `The ghost needs rest: too many chaos requests. Try again in ${seconds} seconds.`,
        },
        HttpStatus.TOO_MANY_REQUESTS,
      );
    }

    request[CHAOS_RESERVATION_KEY] = result.reservation;
    return true;
  }
}
