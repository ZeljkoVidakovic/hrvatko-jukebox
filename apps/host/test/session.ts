import type { FastifyInstance } from 'fastify';

export async function prepareHost(app: FastifyInstance, nickname = 'Ana') {
  const setup = await app.inject({
    method: 'POST',
    url: '/api/setup',
    payload: { password: 'correct-horse' },
  });
  if (setup.statusCode !== 200) throw new Error(`setup failed ${setup.statusCode} ${setup.body}`);
  const joinToken = setup.json().joinToken as string;
  const login = await app.inject({
    method: 'POST',
    url: '/api/admin/login',
    payload: { password: 'correct-horse' },
  });
  if (login.statusCode !== 200) throw new Error(`login failed ${login.body}`);
  const adminToken = login.json().adminToken as string;
  const join = await app.inject({
    method: 'POST',
    url: '/api/join',
    payload: { joinToken, nickname },
  });
  if (join.statusCode !== 201) throw new Error(`join failed ${join.body}`);
  const userToken = join.json().userToken as string;
  return { adminToken, userToken, joinToken };
}

export function bearer(token: string): { authorization: string } {
  return { authorization: `Bearer ${token}` };
}
