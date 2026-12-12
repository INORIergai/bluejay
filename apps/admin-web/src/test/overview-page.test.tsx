import { beforeEach, describe, expect, it } from 'vitest';
import { screen } from '@testing-library/react';
import { OverviewPage } from '../pages/OverviewPage';
import { enableMockApi, renderWithProviders } from './utils';

beforeEach(() => {
  enableMockApi();
});

describe('总览大盘', () => {
  it('展示在线客户端、健康度与待处理指标', async () => {
    renderWithProviders(<OverviewPage />);

    expect(await screen.findByText('在线 Windows 客户端')).toBeInTheDocument();
    expect(screen.getByText('142')).toBeInTheDocument();
    expect(screen.getByText('99.88%')).toBeInTheDocument();
    expect(screen.getByText('在线率 88.8%')).toBeInTheDocument();
    expect(screen.getByText('待处理 P0–P1 Bug')).toBeInTheDocument();
    expect(screen.getByText(/近 7 日活跃 Windows 客户端/)).toBeInTheDocument();
    expect(
      screen.getByLabelText(/近 7 日活跃终端与异常率趋势/),
    ).toBeInTheDocument();
  });
});
