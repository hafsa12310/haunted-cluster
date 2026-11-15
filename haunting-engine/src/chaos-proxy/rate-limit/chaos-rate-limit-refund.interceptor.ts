/**
 * Gives the rate-limit slot back when a chaos request fails validation (400) or names
 * an unknown service (404). Both are rejected before reaching a victim service.
 * Every other error is rethrown untouched and keeps its slot.
 * Requirements: 9.12
 */

import {
  CallHandler,
  ExecutionContext,
  HttpException,
  HttpStatus,
  Injectable,
  NestInterceptor,
} from '@nestjs/common';
import { Observable, catchError, throwError } from 'rxjs';
import { CHAOS_RESERVATION_KEY, ChaosGuardRequest } from './chaos-rate-limit.guard';
import { ChaosRateLimitService } from './chaos-rate-limit.service';

const REFUNDED_STATUSES: readonly number[] = [HttpStatus.BAD_REQUEST, HttpStatus.NOT_FOUND];

@Injectable()
export class ChaosRateLimitRefundInterceptor implements NestInterceptor {
  constructor(private readonly rateLimit: ChaosRateLimitService) {}

  intercept(context: ExecutionContext, next: CallHandler): Observable<unknown> {
    const request = context.switchToHttp().getRequest<ChaosGuardRequest>();

    return next.handle().pipe(
      catchError((error: unknown) => {
        const reservation = request[CHAOS_RESERVATION_KEY];
        if (
          reservation !== undefined &&
          error instanceof HttpException &&
          REFUNDED_STATUSES.includes(error.getStatus())
        ) {
          this.rateLimit.refund(reservation);
        }
        return throwError(() => error);
      }),
    );
  }
}
