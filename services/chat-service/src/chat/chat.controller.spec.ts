import { BadRequestException, ForbiddenException, ServiceUnavailableException, UnauthorizedException } from '@nestjs/common';
import type { Response as ExpressResponse } from 'express';

import { AuthService } from '../auth/auth.service';
import { MembershipService } from '../membership/membership.service';
import { ChatController } from './chat.controller';
import { ChatService } from './chat.service';
import { DecisionService } from './decision.service';

describe('ChatController', () => {
  const auth = 'Bearer t';
  let controller: ChatController;
  let membershipService: { assertMember: jest.Mock; isMember: jest.Mock };
  let decisionService: {
    register: jest.Mock;
    unregister: jest.Mock;
    list: jest.Mock;
  };
  let chatService: {
    getChannels: jest.Mock;
    getChannel: jest.Mock;
    createChannel: jest.Mock;
    renameChannel: jest.Mock;
    createMessage: jest.Mock;
    getMessage: jest.Mock;
  };

  beforeEach(() => {
    decisionService = {
      register: jest.fn(),
      unregister: jest.fn().mockResolvedValue(undefined),
      list: jest.fn().mockResolvedValue([]),
    };
    membershipService = {
      assertMember: jest.fn().mockResolvedValue(undefined),
      isMember: jest.fn().mockResolvedValue(true),
    };
    chatService = {
      getChannels: jest.fn().mockResolvedValue([]),
      getChannel: jest.fn().mockResolvedValue({ orgId: 'org1' }),
      createChannel: jest.fn().mockResolvedValue({}),
      renameChannel: jest.fn().mockResolvedValue({ id: 'ch1', name: '새 이름' }),
      createMessage: jest.fn().mockResolvedValue({}),
      getMessage: jest.fn().mockResolvedValue({ _id: 'm1', orgId: 'org1' }),
    };

    controller = new ChatController(
      chatService as unknown as ChatService,
      {
        verifyToken: jest.fn().mockResolvedValue({ userId: 'u1' }),
      } as unknown as AuthService,
      membershipService as unknown as MembershipService,
      decisionService as unknown as DecisionService,
    );
  });

  it('orgId 쿼리가 여러 번 오면 400', async () => {
    await expect(
      controller.getChannels(auth, ['a', 'b']),
    ).rejects.toBeInstanceOf(BadRequestException);
  });

  describe('채팅 메시지에서 카드 만들기', () => {
    const http = () => ({ status: jest.fn() });
    const response = (code: number, value: unknown = null) =>
      new Response(JSON.stringify(value), { status: code });
    const convert = (reply = http(), requestId?: string) =>
      controller.messageToCard(auth, requestId, 'm1', reply as unknown as ExpressResponse);

    beforeEach(() => {
      jest.replaceProperty(process, 'env', { ...process.env, BOARD_SERVICE_URL: 'https://board.test' });
      chatService.getMessage.mockResolvedValue({ orgId: 'org1', channelId: 'ch1', text: '제목\n본문' });
    });

    afterEach(() => jest.restoreAllMocks());

    it('서버 오류를 재시도하고 상태와 카드 응답을 전달한다', async () => {
      const reply = http();
      const send = jest.spyOn(globalThis, 'fetch').mockResolvedValueOnce(response(503))
        .mockResolvedValueOnce(response(201, { id: 1 }));
      await expect(convert(reply, 'trace')).resolves.toEqual({ id: 1 });
      expect(send).toHaveBeenCalledTimes(2);
      expect(send).toHaveBeenLastCalledWith(new URL('https://board.test/internal/boards/org1/cards'), expect.objectContaining({
        method: 'POST',
        headers: { authorization: auth, 'content-type': 'application/json', 'x-request-id': 'trace' },
        body: JSON.stringify({ sourceMessageId: 'm1', sourceChannelId: 'ch1', title: '제목', content: '제목\n본문' }),
      }));
      expect(reply.status).toHaveBeenCalledWith(201);
    });

    it.each([
      [401, UnauthorizedException],
      [403, ForbiddenException],
      [400, ServiceUnavailableException],
      [200, ServiceUnavailableException],
    ])('칸반 API가 %i 또는 비어 있는 응답을 반환하면 오류를 전달한다', async (code, failure) => {
      jest.spyOn(globalThis, 'fetch').mockResolvedValue(response(code));
      await expect(convert()).rejects.toBeInstanceOf(failure);
    });

    it('서비스 연결 설정을 확인하고 네트워크 재시도 횟수를 제한한다', async () => {
      const send = jest.spyOn(globalThis, 'fetch').mockRejectedValue(new Error('connection'));
      await expect(convert()).rejects.toBeInstanceOf(ServiceUnavailableException);
      expect(send).toHaveBeenCalledTimes(2);
      delete process.env.BOARD_SERVICE_URL;
      await expect(convert()).rejects.toBeInstanceOf(ServiceUnavailableException);
      expect(send).toHaveBeenCalledTimes(2);
    });
  });

  it.each([
    [{ orgId: 1, name: 'a' }],
    [{ orgId: 'org1', name: 5 }],
    [{ orgId: 'org1', name: 'a', type: {} }],
  ])('채널 생성 본문에 문자열이 아닌 값이 있으면 400: %j', async (body) => {
    await expect(controller.createChannel(auth, body)).rejects.toBeInstanceOf(
      BadRequestException,
    );
    expect(chatService.createChannel).not.toHaveBeenCalled();
  });

  it.each([
    [{ clientMessageId: 123, text: 'hi' }],
    [{ clientMessageId: 'c1', text: ['hi'] }],
  ])('메시지 본문에 문자열이 아닌 값이 있으면 400: %j', async (body) => {
    await expect(
      controller.createMessage(auth, 'ch1', body),
    ).rejects.toBeInstanceOf(BadRequestException);
    expect(chatService.createMessage).not.toHaveBeenCalled();
  });

  it('정상 값은 서비스로 넘긴다', async () => {
    await controller.createMessage(auth, 'ch1', {
      clientMessageId: 'c1',
      text: 'hi',
    });

    expect(chatService.createMessage).toHaveBeenCalledWith(
      'ch1',
      'u1',
      'c1',
      'hi',
      [],
      [],
    );
  });

  describe('확인 요청 대상', () => {
    const send = (acknowledgementUserIds: unknown) =>
      controller.createMessage(auth, 'ch1', {
        clientMessageId: 'c1',
        text: 'hi',
        acknowledgementUserIds,
      });

    it.each([
      ['문자열', 'u2'],
      ['숫자 목록', [1]],
      ['빈 문자열', ['']],
    ])('%s이면 400', async (_name, value) => {
      await expect(send(value)).rejects.toBeInstanceOf(BadRequestException);
    });

    it('21명 이상이면 400', async () => {
      const many = Array.from({ length: 21 }, (_, i) => `u${i}`);
      await expect(send(many)).rejects.toBeInstanceOf(BadRequestException);
    });

    it('조직 멤버가 아닌 사람이 있으면 400', async () => {
      membershipService.isMember.mockImplementation((_org, id) =>
        Promise.resolve(id !== 'outsider'),
      );
      await expect(send(['u2', 'outsider'])).rejects.toBeInstanceOf(
        BadRequestException,
      );
      expect(chatService.createMessage).not.toHaveBeenCalled();
    });

    it('중복을 빼고 서비스로 넘긴다', async () => {
      await send(['u2', 'u3', 'u2']);
      expect(chatService.createMessage).toHaveBeenCalledWith(
        'ch1',
        'u1',
        'c1',
        'hi',
        ['u2', 'u3'],
        [],
      );
    });
  });

  describe('결정 등록', () => {
    const res = () => ({ status: jest.fn() });

    it('처음 등록이면 201', async () => {
      decisionService.register.mockResolvedValue({
        decision: { id: 'd1' },
        created: true,
      });
      const r = res();
      await expect(
        controller.registerDecision(auth, 'm1', r as never),
      ).resolves.toEqual({ id: 'd1' });
      expect(r.status).toHaveBeenCalledWith(201);
    });

    it('이미 등록된 메시지면 200', async () => {
      decisionService.register.mockResolvedValue({
        decision: { id: 'd1' },
        created: false,
      });
      const r = res();
      await controller.registerDecision(auth, 'm1', r as never);
      expect(r.status).toHaveBeenCalledWith(200);
    });

    it('메시지 조직의 멤버가 아니면 등록하지 않는다', async () => {
      membershipService.assertMember.mockRejectedValue(new Error('403'));
      await expect(
        controller.registerDecision(auth, 'm1', res() as never),
      ).rejects.toThrow('403');
      expect(decisionService.register).not.toHaveBeenCalled();
    });

    it('고정 해제는 메시지 조직의 멤버인지 확인하고 지운다', async () => {
      await controller.unregisterDecision(auth, 'm1');

      expect(membershipService.assertMember).toHaveBeenCalledWith(
        'org1',
        'u1',
        't',
      );
      expect(decisionService.unregister).toHaveBeenCalledWith('m1');
    });

    it('멤버가 아니면 고정을 풀지 않는다', async () => {
      membershipService.assertMember.mockRejectedValue(new Error('403'));

      await expect(controller.unregisterDecision(auth, 'm1')).rejects.toThrow(
        '403',
      );
      expect(decisionService.unregister).not.toHaveBeenCalled();
    });

    it('목록은 orgId가 문자열이 아니면 400', async () => {
      await expect(
        controller.getDecisions(auth, ['a', 'b']),
      ).rejects.toBeInstanceOf(BadRequestException);
    });
  });

  describe('첨부', () => {
    const file = {
      fileId: '5',
      name: '기획서.pdf',
      contentType: 'application/pdf',
    };
    const send = (attachments: unknown) =>
      controller.createMessage(auth, 'ch1', {
        clientMessageId: 'c1',
        text: '',
        attachments,
      });

    it.each([
      ['목록이 아님', file],
      ['fileId 없음', [{ name: 'a', contentType: 'b' }]],
      ['숫자 fileId', [{ ...file, fileId: 5 }]],
      ['6개', Array.from({ length: 6 }, () => file)],
    ])('%s이면 400', async (_name, value) => {
      await expect(send(value)).rejects.toBeInstanceOf(BadRequestException);
      expect(chatService.createMessage).not.toHaveBeenCalled();
    });

    it('필요한 칸만 골라 서비스로 넘긴다', async () => {
      await send([{ ...file, extra: 'x' }]);
      expect(chatService.createMessage).toHaveBeenCalledWith(
        'ch1',
        'u1',
        'c1',
        '',
        [],
        [file],
      );
    });
  });

  describe('채널 이름 바꾸기', () => {
    it.each([[{}], [{ name: 5 }], [{ name: '   ' }]])(
      '이름이 없거나 문자열이 아니면 400: %j',
      async (body) => {
        await expect(
          controller.renameChannel(auth, 'ch1', body),
        ).rejects.toBeInstanceOf(BadRequestException);
        expect(chatService.renameChannel).not.toHaveBeenCalled();
      },
    );

    it('채널 조직의 멤버인지 확인하고 서비스로 넘긴다', async () => {
      await controller.renameChannel(auth, 'ch1', { name: '새 이름' });

      expect(membershipService.assertMember).toHaveBeenCalledWith(
        'org1',
        'u1',
        't',
      );
      expect(chatService.renameChannel).toHaveBeenCalledWith('ch1', '새 이름');
    });

    it('멤버가 아니면 바꾸지 않는다', async () => {
      membershipService.assertMember.mockRejectedValue(new Error('403'));

      await expect(
        controller.renameChannel(auth, 'ch1', { name: '새 이름' }),
      ).rejects.toThrow('403');
      expect(chatService.renameChannel).not.toHaveBeenCalled();
    });
  });
});
