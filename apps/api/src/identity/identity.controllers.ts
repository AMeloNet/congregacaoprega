import { PrivacyService } from '../privacy.service.js';
import { ReservationEditService } from '../reservation-edit.service.js';
import { PublisherRegistrationService } from '../publisher-registration.service.js';
import { EquipmentService } from '../equipment.service.js';
import { MonthlyScheduleService } from '../monthly-schedule.service.js';
import { ReservationsService } from '../reservations.service.js';
import { RecurrenceService } from '../recurrence.service.js';
import { ReservationInvitationsService } from '../reservation-invitations.service.js';
import { ScheduleNoticesService } from '../schedule-notices.service.js';
import { ReservationChangesService } from '../reservation-changes.service.js';
import { ScheduleAlertsService } from '../schedule-alerts.service.js';
import { PublisherProfilesService } from '../publisher-profiles.service.js';
import { ReservationAdministrationService } from '../reservation-administration.service.js';
import { ScheduleReportsService } from '../schedule-reports.service.js';
import { PointsService } from '../points.service.js';
import { WeeklyHoursService } from '../weekly-hours.service.js';
import {
  BadRequestException,
  Body,
  ConflictException,
  Controller,
  ForbiddenException,
  Get,
  GoneException,
  Headers,
  Header,
  Logger,
  NotFoundException,
  Param,
  Patch,
  Post,
  Put,
  Req,
  Res,
  UnauthorizedException,
} from '@nestjs/common';
import type { SessionIdentity } from '../auth/session.store.js';
import { AuthDiagnosticError } from '../auth/auth-diagnostic.error.js';
import type { AuthenticatedIdentity } from './identity.service.js';
import type { LocalRole } from './identity.repository.js';
import { IdentityRuntime } from './identity.runtime.js';

const sessionCookie = 'cp_session';
const flowCookie = 'cp_login';

type HttpRequest = {
  headers: { cookie?: string };
  query: Record<string, unknown>;
};
type HttpResponse = {
  cookie(name: string, value: string, options: Record<string, unknown>): void;
  clearCookie(name: string, options: Record<string, unknown>): void;
  redirect(url: string): void;
  status(code: number): HttpResponse;
  send(body?: unknown): void;
};

function readCookie(request: HttpRequest, name: string): string | undefined {
  const header = request.headers.cookie;
  if (!header) return undefined;
  for (const pair of header.split(';')) {
    const separator = pair.indexOf('=');
    if (separator > 0 && pair.slice(0, separator).trim() === name) {
      return decodeURIComponent(pair.slice(separator + 1).trim());
    }
  }
  return undefined;
}

function fail(error: unknown): never {
  if (error instanceof ForbiddenException) throw error;
  const message =
    error instanceof Error
      ? error.message
      : 'Não foi possível concluir a operação.';
  if (
    message === 'Acesso negado.' ||
    message.startsWith('Confirme seu e-mail')
  ) {
    throw new ForbiddenException({ code: 'ACCESS_DENIED', message });
  }
  if (message === 'Recurso não encontrado.') {
    throw new NotFoundException({ code: 'NOT_FOUND', message });
  }
  if (message === 'Convite expirado.') {
    throw new GoneException({ code: 'INVITATION_EXPIRED', message });
  }
  if (
    message === 'Convite indisponível.' ||
    message.includes('já foi inicializada') ||
    message.startsWith('Defina outro administrador')
  ) {
    throw new ConflictException({ code: 'STATE_CONFLICT', message });
  }
  if (message.startsWith('Este convite pertence')) {
    throw new ForbiddenException({ code: 'WRONG_RECIPIENT', message });
  }
  throw new BadRequestException({
    code: 'INVALID_REQUEST',
    message: 'Não foi possível concluir a operação.',
  });
}

@Controller('auth')
export class AuthController {
  private readonly logger = new Logger(AuthController.name);

  constructor(private readonly runtime: IdentityRuntime) {}

  @Get('login')
  async login(@Res() response: HttpResponse): Promise<void> {
    const login = await this.runtime.auth.beginLogin();
    response.cookie(flowCookie, login.flowCookie, {
      httpOnly: true,
      sameSite: 'lax',
      secure: this.runtime.config.secureCookies,
      maxAge: 10 * 60 * 1000,
      path: '/api/auth/callback',
    });
    response.redirect(login.redirectUrl);
  }

  @Get('callback')
  async callback(
    @Req() request: HttpRequest,
    @Res() response: HttpResponse,
  ): Promise<void> {
    const code =
      typeof request.query.code === 'string' ? request.query.code : '';
    const state =
      typeof request.query.state === 'string' ? request.query.state : '';
    let stage = 'authentication';
    try {
      const result = await this.runtime.auth.completeLogin({
        code,
        state,
        flowCookie: readCookie(request, flowCookie) ?? '',
      });
      stage = 'account_sync';
      await this.runtime.repository.syncExternalAccount(result.identity);
      stage = 'session_response';
      response.clearCookie(flowCookie, { path: '/api/auth/callback' });
      response.cookie(sessionCookie, result.sessionCookie, {
        httpOnly: true,
        sameSite: 'lax',
        secure: this.runtime.config.secureCookies,
        maxAge: 12 * 60 * 60 * 1000,
        path: '/',
      });
      const destination = new URL(this.runtime.config.logoutUrl);
      destination.hash = 'inicio';
      response.redirect(destination.toString());
    } catch (error) {
      if (error instanceof AuthDiagnosticError) stage = error.stage;
      const reason =
        error instanceof AuthDiagnosticError
          ? error.reason
          : error instanceof Error &&
              /^Auth0 token exchange failed \(\d{3}:[a-z0-9_]{1,64}\)\.$/i.test(
                error.message,
              )
            ? error.message
            : 'unexpected_failure';
      this.logger.warn(`Auth callback failed: stage=${stage} reason=${reason}`);
      response.clearCookie(flowCookie, { path: '/api/auth/callback' });
      throw new UnauthorizedException({
        code: 'INVALID_IDENTITY_RESPONSE',
        message: 'Não foi possível concluir a entrada. Tente novamente.',
      });
    }
  }

  @Get('logout')
  async logout(
    @Req() request: HttpRequest,
    @Res() response: HttpResponse,
  ): Promise<void> {
    const redirect = await this.runtime.auth.logout(
      readCookie(request, sessionCookie),
    );
    response.clearCookie(sessionCookie, { path: '/' });
    response.redirect(redirect);
  }

  @Get('recover')
  recover(@Res() response: HttpResponse): void {
    response.redirect('/api/auth/login');
  }
}

@Controller()
export class IdentityController {
  constructor(private readonly runtime: IdentityRuntime) {}

  @Put('congregations/:id/reservations/:reservationId/configuration')
  async editReservation(
    @Req() request: HttpRequest,
    @Headers('x-csrf-token') csrf: string | undefined,
    @Param('id') id: string,
    @Param('reservationId') reservationId: string,
    @Body() body: unknown,
  ) {
    const { account } = await this.requireIdentity(request, csrf);
    return new ReservationEditService(this.runtime.pool).execute(
      account.accountId,
      id,
      reservationId,
      body,
    );
  }
  @Get('privacy/account')
  @Header('Cache-Control', 'private, no-store')
  async privacyAccount(@Req() request: HttpRequest) {
    const { account } = await this.requireIdentity(request, undefined, false);
    if (!account.emailVerified) throw new ForbiddenException();
    return { accountId: account.accountId };
  }

  @Get('privacy/dependents')
  @Header('Cache-Control', 'private, no-store')
  async dependents(@Req() request: HttpRequest) {
    const { account } = await this.requireIdentity(request, undefined, false);
    if (!account.emailVerified) throw new ForbiddenException();
    return new PrivacyService(this.runtime.pool).dependents(account.accountId);
  }

  @Get('congregations/:id/privacy/people')
  @Header('Cache-Control', 'private, no-store')
  async people(@Req() request: HttpRequest, @Param('id') id: string) {
    const { account } = await this.requireIdentity(request, undefined, false);
    return new PrivacyService(this.runtime.pool).execute(
      account.accountId,
      id,
      'people',
    );
  }

  @Get('congregations/:id/privacy/links')
  @Header('Cache-Control', 'private, no-store')
  async links(@Req() request: HttpRequest, @Param('id') id: string) {
    const { account } = await this.requireIdentity(request, undefined, false);
    return new PrivacyService(this.runtime.pool).execute(
      account.accountId,
      id,
      'links',
    );
  }

  @Post('congregations/:id/privacy/:action')
  @Header('Cache-Control', 'private, no-store')
  async privacy(
    @Req() request: HttpRequest,
    @Headers('x-csrf-token') csrf: string | undefined,
    @Param('id') id: string,
    @Param('action') action: string,
    @Body() body: unknown,
  ) {
    const { account } = await this.requireIdentity(request, csrf);
    if (action === 'links' || action === 'people')
      throw new BadRequestException();
    return new PrivacyService(this.runtime.pool).execute(
      account.accountId,
      id,
      action,
      body,
    );
  }

  @Get('registration')
  async registration(@Req() request: HttpRequest) {
    const { account } = await this.requireIdentity(request, undefined, false);
    return new PublisherRegistrationService(this.runtime.pool).profile(
      account.accountId,
    );
  }
  @Put('registration')
  async register(
    @Req() request: HttpRequest,
    @Headers('x-csrf-token') csrf: string | undefined,
    @Body() body: unknown,
  ) {
    const { account } = await this.requireIdentity(request, csrf);
    return new PublisherRegistrationService(this.runtime.pool).profile(
      account.accountId,
      body,
    );
  }
  @Post('congregations/:id/approve-code')
  async approveCode(
    @Req() request: HttpRequest,
    @Headers('x-csrf-token') csrf: string | undefined,
    @Param('id') id: string,
    @Body() body: unknown,
  ) {
    const { account } = await this.requireIdentity(request, csrf);
    return new PublisherRegistrationService(this.runtime.pool).approve(
      account.accountId,
      id,
      body,
    );
  }
  @Get('congregations/:id/points/:pointId/photo')
  async pointPhoto(
    @Req() request: HttpRequest,
    @Param('id') id: string,
    @Param('pointId') pointId: string,
  ) {
    const { account } = await this.requireIdentity(request, undefined, false);
    return new PointsService(this.runtime.pool).execute(
      account.accountId,
      id,
      'photo',
      undefined,
      pointId,
    );
  }

  @Get('session')
  async session(@Req() request: HttpRequest) {
    const session = await this.runtime.auth.currentSession(
      readCookie(request, sessionCookie),
    );
    if (!session) return { authenticated: false };
    const account = await this.runtime.repository.syncExternalAccount(session);
    const view = await this.runtime.identity.sessionFor(account);
    return {
      ...view,
      csrfToken: session.csrfToken,
      activeCongregationId: session.activeCongregationId,
    };
  }

  @Put('session/congregation')
  async selectCongregation(
    @Req() request: HttpRequest,
    @Headers('x-csrf-token') csrf: string | undefined,
    @Body() body: { congregationId?: string },
    @Res() response: HttpResponse,
  ): Promise<void> {
    const { session, account, cookie } = await this.requireIdentity(
      request,
      csrf,
    );
    const congregationId = body.congregationId ?? '';
    const membership = await this.runtime.repository.membership(
      account.accountId,
      congregationId,
    );
    if (!membership || membership.status !== 'ACTIVE') {
      throw new ForbiddenException({
        code: 'ACCESS_DENIED',
        message: 'Acesso negado.',
      });
    }
    if (
      !(await this.runtime.auth.setActiveCongregation(cookie, congregationId))
    ) {
      throw new UnauthorizedException();
    }
    session.activeCongregationId = congregationId;
    response.status(204).send();
  }

  @Post('bootstrap/master')
  async bootstrap(
    @Headers('x-bootstrap-secret') secret: string | undefined,
    @Body() body: { email?: string },
  ) {
    if (!body.email) throw new BadRequestException();
    try {
      const issued = await this.runtime.identity.issueMasterBootstrap(
        secret ?? '',
        body.email,
      );
      return { invitationId: issued.invitationId, expiresAt: issued.expiresAt };
    } catch (error) {
      fail(error);
    }
  }

  @Post('invitations/:token/accept')
  async accept(
    @Req() request: HttpRequest,
    @Headers('x-csrf-token') csrf: string | undefined,
    @Param('token') token: string,
    @Res() response: HttpResponse,
  ): Promise<void> {
    const { account } = await this.requireIdentity(request, csrf);
    try {
      await this.runtime.identity.acceptInvitation(account, token);
      response.status(204).send();
    } catch (error) {
      fail(error);
    }
  }

  @Post('invitations/:token/decline')
  async decline(
    @Req() request: HttpRequest,
    @Headers('x-csrf-token') csrf: string | undefined,
    @Param('token') token: string,
    @Res() response: HttpResponse,
  ): Promise<void> {
    const { account } = await this.requireIdentity(request, csrf);
    try {
      await this.runtime.identity.declineInvitation(account, token);
      response.status(204).send();
    } catch (error) {
      fail(error);
    }
  }

  @Post('invitations/:id/revoke')
  async revokeInvitation(
    @Req() request: HttpRequest,
    @Headers('x-csrf-token') csrf: string | undefined,
    @Param('id') id: string,
    @Res() response: HttpResponse,
  ): Promise<void> {
    const { account } = await this.requireIdentity(request, csrf);
    try {
      await this.runtime.identity.revokeInvitation(account, id);
      response.status(204).send();
    } catch (error) {
      fail(error);
    }
  }

  @Get('congregations/:id/memberships')
  async memberships(
    @Req() request: HttpRequest,
    @Param('id') congregationId: string,
  ) {
    const { account } = await this.requireIdentity(request, undefined, false);
    try {
      return await this.runtime.identity.listMemberships(
        account,
        congregationId,
      );
    } catch (error) {
      fail(error);
    }
  }

  @Get('congregations/:id/invitations')
  async invitationDeliveries(
    @Req() request: HttpRequest,
    @Param('id') congregationId: string,
  ) {
    const { account } = await this.requireIdentity(request, undefined, false);
    try {
      return await this.runtime.identity.listInvitationDeliveries(
        account,
        congregationId,
      );
    } catch (error) {
      fail(error);
    }
  }

  @Post('congregations/:id/invitations/:role')
  async invite(
    @Req() request: HttpRequest,
    @Headers('x-csrf-token') csrf: string | undefined,
    @Param('id') congregationId: string,
    @Param('role') roleSegment: string,
    @Body() body: { email?: string },
  ) {
    const { account } = await this.requireIdentity(request, csrf);
    if (!body.email || !['admin', 'publisher'].includes(roleSegment)) {
      throw new BadRequestException();
    }
    const role: LocalRole =
      roleSegment === 'admin' ? 'LOCAL_ADMIN' : 'PUBLISHER';
    try {
      const issued = await this.runtime.identity.inviteMember(account, {
        congregationId,
        email: body.email,
        role,
      });
      return {
        invitationId: issued.invitationId,
        expiresAt: issued.expiresAt,
        mailState: 'pending',
      };
    } catch (error) {
      fail(error);
    }
  }

  @Post('memberships/:id/:action')
  async membershipStatus(
    @Req() request: HttpRequest,
    @Headers('x-csrf-token') csrf: string | undefined,
    @Param('id') id: string,
    @Param('action') action: string,
    @Res() response: HttpResponse,
  ): Promise<void> {
    if (!['revoke', 'reactivate'].includes(action))
      throw new NotFoundException();
    const { account } = await this.requireIdentity(request, csrf);
    try {
      await this.runtime.identity.changeMembershipStatus(
        account,
        id,
        action === 'revoke' ? 'REVOKED' : 'ACTIVE',
      );
      response.status(204).send();
    } catch (error) {
      fail(error);
    }
  }

  @Patch('memberships/:id/role')
  async membershipRole(
    @Req() request: HttpRequest,
    @Headers('x-csrf-token') csrf: string | undefined,
    @Param('id') id: string,
    @Body() body: { role?: LocalRole },
    @Res() response: HttpResponse,
  ): Promise<void> {
    if (!body.role || !['PUBLISHER', 'LOCAL_ADMIN'].includes(body.role)) {
      throw new BadRequestException();
    }
    const { account } = await this.requireIdentity(request, csrf);
    try {
      await this.runtime.identity.changeMembershipRole(account, id, body.role);
      response.status(204).send();
    } catch (error) {
      fail(error);
    }
  }

  @Get('congregations/:id/equipment')
  async equipmentList(@Req() request: HttpRequest, @Param('id') id: string) {
    const { account } = await this.requireIdentity(request, undefined, false);
    return new EquipmentService(this.runtime.pool).execute(
      account.accountId,
      id,
      'list',
    );
  }

  @Post('congregations/:id/equipment')
  async equipmentCreate(
    @Req() request: HttpRequest,
    @Headers('x-csrf-token') csrf: string | undefined,
    @Param('id') id: string,
    @Body() body: unknown,
  ) {
    const { account } = await this.requireIdentity(request, csrf);
    return new EquipmentService(this.runtime.pool).execute(
      account.accountId,
      id,
      'create',
      body,
    );
  }

  @Patch('congregations/:id/equipment/:equipmentId/state')
  async equipmentState(
    @Req() request: HttpRequest,
    @Headers('x-csrf-token') csrf: string | undefined,
    @Param('id') id: string,
    @Param('equipmentId') equipmentId: string,
    @Body() body: unknown,
  ) {
    const { account } = await this.requireIdentity(request, csrf);
    return new EquipmentService(this.runtime.pool).execute(
      account.accountId,
      id,
      'state',
      body,
      equipmentId,
    );
  }

  @Get('congregations/:id/points')
  async pointsList(@Req() request: HttpRequest, @Param('id') id: string) {
    const { account } = await this.requireIdentity(request, undefined, false);
    return new PointsService(this.runtime.pool).execute(
      account.accountId,
      id,
      'list',
    );
  }

  @Post('congregations/:id/points')
  async pointsCreate(
    @Req() request: HttpRequest,
    @Headers('x-csrf-token') csrf: string | undefined,
    @Param('id') id: string,
    @Body() body: unknown,
  ) {
    const { account } = await this.requireIdentity(request, csrf);
    return new PointsService(this.runtime.pool).execute(
      account.accountId,
      id,
      'create',
      body,
    );
  }

  @Put('congregations/:id/points/:pointId')
  async pointsUpdate(
    @Req() request: HttpRequest,
    @Headers('x-csrf-token') csrf: string | undefined,
    @Param('id') id: string,
    @Param('pointId') pointId: string,
    @Body() body: unknown,
  ) {
    const { account } = await this.requireIdentity(request, csrf);
    return new PointsService(this.runtime.pool).execute(
      account.accountId,
      id,
      'update',
      body,
      pointId,
    );
  }

  @Get('congregations/:id/points/:pointId/weekly-hours')
  async weeklyHoursGet(
    @Req() request: HttpRequest,
    @Param('id') id: string,
    @Param('pointId') pointId: string,
  ) {
    const { account } = await this.requireIdentity(request, undefined, false);
    return new WeeklyHoursService(this.runtime.pool).execute(
      account.accountId,
      id,
      pointId,
      'get',
    );
  }

  @Put('congregations/:id/points/:pointId/weekly-hours')
  async weeklyHoursSave(
    @Req() request: HttpRequest,
    @Headers('x-csrf-token') csrf: string | undefined,
    @Param('id') id: string,
    @Param('pointId') pointId: string,
    @Body() body: unknown,
  ) {
    const { account } = await this.requireIdentity(request, csrf);
    return new WeeklyHoursService(this.runtime.pool).execute(
      account.accountId,
      id,
      pointId,
      'save',
      body,
    );
  }

  @Get('congregations/:id/schedule')
  async monthlySchedule(@Req() request: HttpRequest, @Param('id') id: string) {
    const { account } = await this.requireIdentity(request, undefined, false);
    return new MonthlyScheduleService(this.runtime.pool).execute(
      account.accountId,
      id,
      'get',
    );
  }

  @Post('congregations/:id/reservations')
  async reservationCreate(
    @Req() request: HttpRequest,
    @Headers('x-csrf-token') csrf: string | undefined,
    @Param('id') id: string,
    @Body() body: unknown,
  ) {
    const { account } = await this.requireIdentity(request, csrf);
    return new ReservationsService(this.runtime.pool).create(
      account.accountId,
      id,
      body,
    );
  }

  @Post('congregations/:id/reservations/:reservationId/join')
  async reservationJoin(
    @Req() request: HttpRequest,
    @Headers('x-csrf-token') csrf: string | undefined,
    @Param('id') id: string,
    @Param('reservationId') reservationId: string,
    @Body() body: unknown,
  ) {
    const { account } = await this.requireIdentity(request, csrf);
    return new ReservationsService(this.runtime.pool).join(
      account.accountId,
      id,
      reservationId,
      body,
    );
  }

  @Put('congregations/:id/reservations/:reservationId/third-position')
  async reservationThirdPosition(
    @Req() request: HttpRequest,
    @Headers('x-csrf-token') csrf: string | undefined,
    @Param('id') id: string,
    @Param('reservationId') reservationId: string,
    @Body() body: unknown,
  ) {
    const { account } = await this.requireIdentity(request, csrf);
    return new ReservationsService(this.runtime.pool).thirdPosition(
      account.accountId,
      id,
      reservationId,
      body,
    );
  }

  @Get('congregations/:id/reservations/:reservationId/contacts/:position')
  @Header('Cache-Control', 'private, no-store')
  async reservationContact(
    @Req() request: HttpRequest,
    @Param('id') id: string,
    @Param('reservationId') reservation: string,
    @Param('position') position: string,
  ) {
    const { account } = await this.requireIdentity(request, undefined, false);
    return new PublisherProfilesService(this.runtime.pool).contact(
      account.accountId,
      id,
      reservation,
      position,
    );
  }

  @Get('congregations/:id/publisher-profile')
  @Header('Cache-Control', 'private, no-store')
  async publisherProfile(@Req() request: HttpRequest, @Param('id') id: string) {
    const { account } = await this.requireIdentity(request, undefined, false);
    return new PublisherProfilesService(this.runtime.pool).execute(
      account.accountId,
      id,
    );
  }
  @Put('congregations/:id/publisher-profile')
  async publisherProfileSave(
    @Req() request: HttpRequest,
    @Headers('x-csrf-token') csrf: string | undefined,
    @Param('id') id: string,
    @Body() body: unknown,
  ) {
    const { account } = await this.requireIdentity(request, csrf);
    return new PublisherProfilesService(this.runtime.pool).execute(
      account.accountId,
      id,
      account.accountId,
      body,
    );
  }
  @Put('congregations/:id/publishers/:accountId/name')
  async publisherNameSave(
    @Req() request: HttpRequest,
    @Headers('x-csrf-token') csrf: string | undefined,
    @Param('id') id: string,
    @Param('accountId') target: string,
    @Body() body: unknown,
  ) {
    const { account } = await this.requireIdentity(request, csrf);
    return new PublisherProfilesService(this.runtime.pool).execute(
      account.accountId,
      id,
      target,
      body,
    );
  }
  @Get('congregations/:id/reservation-publishers')
  async reservationPublishers(
    @Req() request: HttpRequest,
    @Param('id') id: string,
  ) {
    const { account } = await this.requireIdentity(request, undefined, false);
    return new PublisherProfilesService(this.runtime.pool).directory(
      account.accountId,
      id,
    );
  }
  @Get('congregations/:id/reservations/:reservationId')
  async reservationDetail(
    @Req() request: HttpRequest,
    @Param('id') id: string,
    @Param('reservationId') reservationId: string,
  ) {
    const { account } = await this.requireIdentity(request, undefined, false);
    return new ReservationAdministrationService(this.runtime.pool).detail(
      account.accountId,
      id,
      reservationId,
    );
  }
  @Post('congregations/:id/reservations/:reservationId/administration')
  async reservationAdministration(
    @Req() request: HttpRequest,
    @Headers('x-csrf-token') csrf: string | undefined,
    @Param('id') id: string,
    @Param('reservationId') reservationId: string,
    @Body() body: unknown,
  ) {
    const { account } = await this.requireIdentity(request, csrf);
    return new ReservationAdministrationService(this.runtime.pool).execute(
      account.accountId,
      id,
      reservationId,
      body,
    );
  }

  @Get('congregations/:id/schedule-alerts')
  async scheduleAlerts(@Req() request: HttpRequest, @Param('id') id: string) {
    const { account } = await this.requireIdentity(request, undefined, false);
    return new ScheduleAlertsService(this.runtime.pool).settings(
      account.accountId,
      id,
    );
  }
  @Put('congregations/:id/schedule-alerts')
  async scheduleAlertsSave(
    @Req() request: HttpRequest,
    @Headers('x-csrf-token') csrf: string | undefined,
    @Param('id') id: string,
    @Body() body: unknown,
  ) {
    const { account } = await this.requireIdentity(request, csrf);
    return new ScheduleAlertsService(this.runtime.pool).settings(
      account.accountId,
      id,
      body,
    );
  }

  @Post('congregations/:id/reservations/:reservationId/cancel')
  async reservationCancel(
    @Req() request: HttpRequest,
    @Headers('x-csrf-token') csrf: string | undefined,
    @Param('id') id: string,
    @Param('reservationId') reservationId: string,
    @Body() body: unknown,
  ) {
    const { account } = await this.requireIdentity(request, csrf);
    return new ReservationChangesService(this.runtime.pool).execute(
      account.accountId,
      id,
      reservationId,
      'cancel',
      body,
    );
  }
  @Post('congregations/:id/reservations/:reservationId/leave')
  async reservationLeave(
    @Req() request: HttpRequest,
    @Headers('x-csrf-token') csrf: string | undefined,
    @Param('id') id: string,
    @Param('reservationId') reservationId: string,
    @Body() body: unknown,
  ) {
    const { account } = await this.requireIdentity(request, csrf);
    return new ReservationChangesService(this.runtime.pool).execute(
      account.accountId,
      id,
      reservationId,
      'leave',
      body,
    );
  }

  @Get('congregations/:id/reservation-inbox')
  async reservationInbox(@Req() request: HttpRequest, @Param('id') id: string) {
    const { account } = await this.requireIdentity(request, undefined, false);
    return new ReservationInvitationsService(this.runtime.pool).inbox(
      account.accountId,
      id,
    );
  }

  @Post('congregations/:id/reservations/:reservationId/invitations')
  async reservationInvite(
    @Req() request: HttpRequest,
    @Headers('x-csrf-token') csrf: string | undefined,
    @Param('id') id: string,
    @Param('reservationId') reservationId: string,
    @Body() body: unknown,
  ) {
    const { account } = await this.requireIdentity(request, csrf);
    return new ReservationInvitationsService(this.runtime.pool).send(
      account.accountId,
      id,
      reservationId,
      body,
    );
  }

  @Post('congregations/:id/reservation-invitations/:invitationId/:action')
  async reservationInvitationAction(
    @Req() request: HttpRequest,
    @Headers('x-csrf-token') csrf: string | undefined,
    @Param('id') id: string,
    @Param('invitationId') invitationId: string,
    @Param('action') action: string,
  ) {
    if (
      action !== 'accept' &&
      action !== 'decline' &&
      action !== 'revoke' &&
      action !== 'resend'
    )
      throw new NotFoundException();
    const { account } = await this.requireIdentity(request, csrf);
    return new ReservationInvitationsService(this.runtime.pool).act(
      account.accountId,
      id,
      invitationId,
      action,
    );
  }

  @Post('congregations/:id/schedule-notices/:noticeId/read')
  async scheduleNoticeRead(
    @Req() request: HttpRequest,
    @Headers('x-csrf-token') csrf: string | undefined,
    @Param('id') id: string,
    @Param('noticeId') noticeId: string,
  ) {
    const { account } = await this.requireIdentity(request, csrf);
    return new ScheduleNoticesService(
      this.runtime.pool,
      this.runtime.email,
    ).read(account.accountId, id, noticeId);
  }

  @Post('congregations/:id/reservations/:reservationId/recurrence')
  async recurrenceActivate(
    @Req() request: HttpRequest,
    @Headers('x-csrf-token') csrf: string | undefined,
    @Param('id') id: string,
    @Param('reservationId') reservationId: string,
  ) {
    const { account } = await this.requireIdentity(request, csrf);
    return new RecurrenceService(this.runtime.pool).activate(
      account.accountId,
      id,
      reservationId,
    );
  }

  @Post('congregations/:id/recurrences/:seriesId/stop')
  async recurrenceStop(
    @Req() request: HttpRequest,
    @Headers('x-csrf-token') csrf: string | undefined,
    @Param('id') id: string,
    @Param('seriesId') seriesId: string,
  ) {
    const { account } = await this.requireIdentity(request, csrf);
    return new RecurrenceService(this.runtime.pool).stop(
      account.accountId,
      id,
      seriesId,
    );
  }

  @Post('congregations/:id/recurrences/:seriesId/retry/:date')
  async recurrenceRetry(
    @Req() request: HttpRequest,
    @Headers('x-csrf-token') csrf: string | undefined,
    @Param('id') id: string,
    @Param('seriesId') seriesId: string,
    @Param('date') date: string,
  ) {
    const { account } = await this.requireIdentity(request, csrf);
    return new RecurrenceService(this.runtime.pool).generate(seriesId, id, {
      accountId: account.accountId,
      retryDate: date,
    });
  }

  @Get('congregations/:id/schedule/:month/report-preview')
  async scheduleReportPreview(
    @Req() request: HttpRequest,
    @Param('id') id: string,
    @Param('month') month: string,
  ) {
    const { account } = await this.requireIdentity(request, undefined, false);
    return new ScheduleReportsService(this.runtime.pool).preview(
      account.accountId,
      id,
      month,
    );
  }
  @Get('congregations/:id/schedule-reports/:reportId')
  async scheduleReportGet(
    @Req() request: HttpRequest,
    @Param('id') id: string,
    @Param('reportId') reportId: string,
  ) {
    const { account } = await this.requireIdentity(request, undefined, false);
    return new ScheduleReportsService(this.runtime.pool).get(
      account.accountId,
      id,
      reportId,
    );
  }
  @Post('congregations/:id/schedule/:month/finalize-print')
  async scheduleReportFinalize(
    @Req() request: HttpRequest,
    @Headers('x-csrf-token') csrf: string | undefined,
    @Param('id') id: string,
    @Param('month') month: string,
    @Body() body: unknown,
  ) {
    const { account } = await this.requireIdentity(request, csrf);
    return new ScheduleReportsService(this.runtime.pool).finalize(
      account.accountId,
      id,
      month,
      body,
    );
  }

  @Post('congregations/:id/schedule/:month/:action')
  async monthlyState(
    @Req() request: HttpRequest,
    @Headers('x-csrf-token') csrf: string | undefined,
    @Param('id') id: string,
    @Param('month') month: string,
    @Param('action') action: string,
  ) {
    if (action !== 'finalize' && action !== 'reopen')
      throw new NotFoundException();
    const { account } = await this.requireIdentity(request, csrf);
    return new MonthlyScheduleService(this.runtime.pool).execute(
      account.accountId,
      id,
      action,
      month,
    );
  }

  private async requireIdentity(
    request: HttpRequest,
    csrf?: string,
    requireCsrf = true,
  ): Promise<{
    session: SessionIdentity;
    account: AuthenticatedIdentity;
    cookie: string;
  }> {
    const cookie = readCookie(request, sessionCookie) ?? '';
    const session = await this.runtime.auth.currentSession(cookie);
    if (!session) throw new UnauthorizedException();
    if (requireCsrf && (!csrf || csrf !== session.csrfToken)) {
      throw new ForbiddenException({
        code: 'INVALID_CSRF',
        message: 'Requisição inválida.',
      });
    }
    const account = await this.runtime.repository.syncExternalAccount(session);
    return { session, account, cookie };
  }
}
