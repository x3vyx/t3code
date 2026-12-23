/* oxlint-disable t3code/no-untranslated-copy -- fork-only copy stays out of the translation files */
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import type { StudioTool } from "@t3tools/contracts/studioTools";
import type { ReactNode } from "react";

import { Row } from "./Row";
import { ToolIcon } from "./ToolIcon";
import { shortVersion, toolExtra, toolStatus } from "./toolModel";

export function ToolRow({
  tool,
  environmentId,
  open,
  onOpenChange,
  children,
}: {
  tool: StudioTool;
  environmentId: EnvironmentId;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  children: ReactNode;
}) {
  return (
    <Row
      icon={<ToolIcon tool={tool} environmentId={environmentId} />}
      title={tool.name}
      suffix={shortVersion(tool.version)}
      subtitle={tool.note ? `Your note: ${tool.note}` : tool.does}
      status={toolStatus(tool)}
      extra={toolExtra(tool)}
      isOff={tool.off}
      open={open}
      onOpenChange={onOpenChange}
    >
      {children}
    </Row>
  );
}
