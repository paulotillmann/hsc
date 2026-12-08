import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";

const n8nUrl = process.env.N8N_MCP_URL || "https://n8n.technocode.site/mcp-server/http";
const n8nToken = process.env.N8N_MCP_TOKEN;
if (!n8nToken) {
  console.error("Erro: defina a variável de ambiente N8N_MCP_TOKEN antes de executar n8n_proxy.mjs.");
  process.exit(1);
}

async function main() {
  // Conecta ao n8n via Streamable HTTP (protocolo correto para /mcp-server/http)
  const clientTransport = new StreamableHTTPClientTransport(new URL(n8nUrl), {
    requestInit: {
      headers: {
        "Authorization": `Bearer ${n8nToken}`
      }
    }
  });

  // Configura a comunicação local via Stdio (Terminal)
  const serverTransport = new StdioServerTransport();

  // Roteia mensagens do n8n (Server) para a IDE local (Client)
  clientTransport.onmessage = async (message) => {
    try {
      await serverTransport.send(message);
    } catch (e) {
      process.stderr.write(`[n8n-proxy] Erro ao enviar para stdio: ${e}\n`);
    }
  };

  // Roteia mensagens da IDE local (Client) para o n8n (Server)
  serverTransport.onmessage = async (message) => {
    try {
      await clientTransport.send(message);
    } catch (e) {
      process.stderr.write(`[n8n-proxy] Erro ao enviar para HTTP: ${e}\n`);
    }
  };

  clientTransport.onerror = (err) => {
    process.stderr.write(`[n8n-proxy] Erro de transporte HTTP: ${err}\n`);
  };

  serverTransport.onerror = (err) => {
    process.stderr.write(`[n8n-proxy] Erro de transporte Stdio: ${err}\n`);
  };

  // Inicia o cliente HTTP primeiro para garantir que a conexão remota está pronta
  await clientTransport.start();

  // Só depois inicia o servidor Stdio para começar a receber comandos da IDE
  await serverTransport.start();

  // Mantém o processo rodando
  process.on('SIGINT', async () => {
    await clientTransport.close();
    await serverTransport.close();
    process.exit(0);
  });
}

main().catch(err => {
  process.stderr.write(`[n8n-proxy] Erro fatal: ${err}\n`);
  process.exit(1);
});
