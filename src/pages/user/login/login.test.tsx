// @ts-ignore
import { TestBrowser } from '@@/testBrowser';
import { fireEvent, render } from '@testing-library/react';
import React, { act } from 'react';
import { vi } from 'vitest';
import { login } from '@/services/ant-design-pro/api';

vi.mock('@/services/ant-design-pro/api', async (importOriginal) => {
  const actual =
    await importOriginal<typeof import('@/services/ant-design-pro/api')>();
  return {
    ...actual,
    currentUser: vi.fn().mockResolvedValue({
      data: { name: 'Admin', userid: '00000001' },
    }),
    login: vi.fn().mockResolvedValue({
      status: 'ok',
      type: 'account',
      currentAuthority: 'admin',
    }),
  };
});

describe('Login Page', () => {
  it('should show login form', async () => {
    const historyRef = React.createRef<any>();
    const rootContainer = render(
      <TestBrowser
        historyRef={historyRef}
        location={{
          pathname: '/user/login',
        }}
      />,
    );

    await rootContainer.findAllByText('AI数字孪生数据中心', {}, { timeout: 10000 });

    act(() => {
      historyRef.current?.push('/user/login');
    });

    expect(
      rootContainer.baseElement?.querySelector('.ant-pro-form-login-desc')
        ?.textContent,
    ).toBe(
      'Ant Design is the most influential web design specification in Xihu district',
    );

    expect(
      rootContainer.getByPlaceholderText('Username: admin or user'),
    ).toBeInTheDocument();
    expect(
      rootContainer.getByPlaceholderText('Password: ant.design'),
    ).toBeInTheDocument();

    rootContainer.unmount();
  });

  it('should login success', async () => {
    const historyRef = React.createRef<any>();
    const rootContainer = render(
      <TestBrowser
        historyRef={historyRef}
        location={{
          pathname: '/user/login',
        }}
      />,
    );

    await rootContainer.findAllByText('AI数字孪生数据中心', {}, { timeout: 10000 });

    const userNameInput = await rootContainer.findByPlaceholderText(
      'Username: admin or user',
    );

    act(() => {
      fireEvent.change(userNameInput, { target: { value: 'admin' } });
    });

    const passwordInput = await rootContainer.findByPlaceholderText(
      'Password: ant.design',
    );

    act(() => {
      fireEvent.change(passwordInput, { target: { value: 'ant.design' } });
    });

    await act(async () => {
      fireEvent.click(await rootContainer.findByText('Login'));
    });

    await rootContainer.findByText('Login successful!');
    expect(vi.mocked(login)).toHaveBeenCalledWith(
      expect.objectContaining({
        username: 'admin',
        password: 'ant.design',
        type: 'account',
      }),
    );

    rootContainer.unmount();
  });
});
