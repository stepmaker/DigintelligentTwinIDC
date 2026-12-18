import { DefaultFooter } from '@ant-design/pro-components';
import React from 'react';

const Footer: React.FC = () => {
  return (
    <DefaultFooter
      style={{
        background: 'none',
      }}
      copyright="© 2026 AI数字孪生数据中心（运维场景化-数据治理/算法治理/技术治理-应用研究平台）"
      links={[]}
    />
  );
};

export default Footer;
