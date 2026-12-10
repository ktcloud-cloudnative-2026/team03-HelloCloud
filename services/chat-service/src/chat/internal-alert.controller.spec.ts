import { BadRequestException, ForbiddenException } from '@nestjs/common';

import { ChatService } from './chat.service';
import { InternalAlertController } from './internal-alert.controller';

describe('InternalAlertController', () => {
  const channel = { orgId: 'org1' };
  const token = 'fixture-alert-token';
  const alert = { orgId: 'org1', text: '장애 알림', alertFingerprint: 'a'.repeat(64) };
  const chat = { getChannel: jest.fn(), createMessage: jest.fn() };
  const controller = new InternalAlertController(chat as unknown as ChatService);

  beforeEach(() => {
    jest.replaceProperty(process, 'env', { ...process.env, CHAT_ALERT_TOKEN: token });
    jest.resetAllMocks();
    chat.getChannel.mockResolvedValue(channel);
  });

  afterEach(() => jest.restoreAllMocks());

  it.each([undefined, 'wrong'])('토큰이 없거나 틀리면 요청을 막는다', async (credential) => {
    await expect(controller.postAlert('ch1', credential, alert)).rejects.toBeInstanceOf(ForbiddenException);
    expect(chat.getChannel).not.toHaveBeenCalled();
  });

  it('다른 조직의 채널에는 기록하지 않는다', async () => {
    await expect(controller.postAlert('ch1', token, { ...alert, orgId: 'other' }))
      .rejects.toBeInstanceOf(ForbiddenException);
    expect(chat.createMessage).not.toHaveBeenCalled();
  });

  it.each([{ text: ' ' }, { text: 'x'.repeat(4001) }, { alertFingerprint: 'bad' }])(
    '올바르지 않은 알림을 거부한다',
    async (change) => {
      await expect(controller.postAlert('ch1', token, { ...alert, ...change }))
        .rejects.toBeInstanceOf(BadRequestException);
    },
  );

  it('경보의 지문을 시스템 메시지 중복 방지 키로 사용한다', async () => {
    await controller.postAlert('ch1', token, alert);
    expect(chat.createMessage).toHaveBeenCalledWith(
      'ch1', 'system:alertmanager', 'system:' + alert.alertFingerprint, alert.text, [], [], 'SYSTEM',
    );
  });
});
