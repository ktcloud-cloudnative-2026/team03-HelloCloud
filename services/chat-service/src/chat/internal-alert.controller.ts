import { createHash, timingSafeEqual } from 'node:crypto';
import { BadRequestException, Body, Controller, ForbiddenException, Headers, Param, Post } from '@nestjs/common';
import { ChatService } from './chat.service';

@Controller('internal/chat')
export class InternalAlertController {
  constructor(private readonly chat: ChatService) {}

  @Post('channels/:id/system-messages')
  async postAlert(
    @Param('id') channelId: string,
    @Headers('x-alert-token') supplied: string | undefined,
    @Body() body: { orgId?: unknown; text?: unknown; alertFingerprint?: unknown },
  ) {
    const secret = process.env.CHAT_ALERT_TOKEN;
    if (!secret || !supplied || !timingSafeEqual(
      createHash('sha256').update(secret).digest(), createHash('sha256').update(supplied).digest(),
    )) throw new ForbiddenException('장애 알림을 보낼 권한이 없습니다.');

    const channel = await this.chat.getChannel(channelId);
    if (body?.orgId !== channel.orgId) throw new ForbiddenException('조직 채널을 확인해 주세요.');
    if (typeof body.alertFingerprint !== 'string' || !/^[a-f0-9]{64}$/.test(body.alertFingerprint)
      || typeof body.text !== 'string' || !body.text.trim() || body.text.length > 4000) {
      throw new BadRequestException('장애 알림을 확인해 주세요.');
    }
    return this.chat.createMessage(
      channelId, 'system:alertmanager', 'system:' + body.alertFingerprint, body.text, [], [], 'SYSTEM',
    );
  }
}
