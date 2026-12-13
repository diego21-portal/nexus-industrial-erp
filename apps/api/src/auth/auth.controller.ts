import { Body, Controller, Get, Header, HttpCode, Post, Req, Res } from '@nestjs/common';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { AuthService } from './auth.service.js';

@Controller('api/auth')
export class AuthController {
  constructor(private readonly auth: AuthService) {}

  @Get('csrf')
  @Header('Cache-Control', 'no-store')
  async csrf(@Req() request: IncomingMessage, @Res({ passthrough: true }) response: ServerResponse) {
    const result = await this.auth.beginLogin(request);
    response.setHeader('Set-Cookie', result.cookie);
    return { csrfToken: result.csrfToken };
  }

  @Post('login')
  @HttpCode(200)
  @Header('Cache-Control', 'no-store')
  async login(
    @Req() request: IncomingMessage,
    @Body() body: unknown,
    @Res({ passthrough: true }) response: ServerResponse,
  ) {
    const result = await this.auth.login(request, body);
    response.setHeader('Set-Cookie', result.cookies);
    return result.session;
  }

  @Get('session')
  @Header('Cache-Control', 'no-store')
  getSession(@Req() request: IncomingMessage) {
    return this.auth.getSession(request);
  }

  @Post('logout')
  @HttpCode(204)
  @Header('Cache-Control', 'no-store')
  async logout(@Req() request: IncomingMessage, @Res({ passthrough: true }) response: ServerResponse) {
    response.setHeader('Set-Cookie', await this.auth.logout(request));
  }

  @Post('organization')
  @HttpCode(200)
  @Header('Cache-Control', 'no-store')
  async selectOrganization(
    @Req() request: IncomingMessage,
    @Body() body: unknown,
    @Res({ passthrough: true }) response: ServerResponse,
  ) {
    const result = await this.auth.selectOrganization(request, body);
    response.setHeader('Set-Cookie', result.cookie);
    return result.session;
  }
}
