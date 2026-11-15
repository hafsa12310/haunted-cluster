import {
  BadRequestException,
  CallHandler,
  ExecutionContext,
  HttpException,
  InternalServerErrorException,
  NotFoundException,
} from '@nestjs/common';
import { lastValueFrom, of, throwError } from 'rxjs';
import { ChaosRateLimitRefundInterceptor } from './chaos-rate-limit-refund.interceptor';
import { CHAOS_RESERVATION_KEY } from './chaos-rate-limit.guard';
import { ChaosRateLimitService, ChaosReservation } from './chaos-rate-limit.service';

const reservation: ChaosReservation = { key: '1.2.3.4', timestamp: 1000 };

function setup(withReservation = true) {
  const refund = jest.fn();
  const interceptor = new ChaosRateLimitRefundInterceptor({
    refund,
  } as unknown as ChaosRateLimitService);
  const request = withReservation ? { [CHAOS_RESERVATION_KEY]: reservation } : {};
  const context = {
    switchToHttp: () => ({ getRequest: () => request }),
  } as unknown as ExecutionContext;
  const run = (handler: CallHandler) => lastValueFrom(interceptor.intercept(context, handler));
  return { refund, run };
}

describe('ChaosRateLimitRefundInterceptor', () => {
  it.each([
    ['400', new BadRequestException('bad')],
    ['404', new NotFoundException('unknown')],
  ])('refunds on %s and rethrows the same error', async (_name, error) => {
    const { refund, run } = setup();
    await expect(run({ handle: () => throwError(() => error) })).rejects.toBe(error);
    expect(refund).toHaveBeenCalledWith(reservation);
  });

  it.each([
    ['500', new InternalServerErrorException()],
    ['502', new HttpException('bad gateway', 502)],
    ['plain Error', new Error('boom')],
  ])('does not refund on %s and rethrows it', async (_name, error) => {
    const { refund, run } = setup();
    await expect(run({ handle: () => throwError(() => error) })).rejects.toBe(error);
    expect(refund).not.toHaveBeenCalled();
  });

  it('does not refund on success', async () => {
    const { refund, run } = setup();
    await expect(run({ handle: () => of('ok') })).resolves.toBe('ok');
    expect(refund).not.toHaveBeenCalled();
  });

  it('rethrows a 400 without refunding when no reservation was stored', async () => {
    const { refund, run } = setup(false);
    const error = new BadRequestException();
    await expect(run({ handle: () => throwError(() => error) })).rejects.toBe(error);
    expect(refund).not.toHaveBeenCalled();
  });
});
