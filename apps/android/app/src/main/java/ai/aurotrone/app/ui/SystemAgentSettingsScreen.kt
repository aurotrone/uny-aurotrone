package ai.aurotrone.app.ui

import ai.aurotrone.app.MainViewModel
import ai.aurotrone.app.i18n.nativeString
import ai.aurotrone.app.systemagent.SystemAgentChatAccess
import ai.aurotrone.app.systemagent.SystemAgentChatMessage
import ai.aurotrone.app.systemagent.SystemAgentChatQuestion
import ai.aurotrone.app.systemagent.SystemAgentChatQuestionOption
import ai.aurotrone.app.systemagent.SystemAgentChatState
import ai.aurotrone.app.ui.design.AuroIcons
import ai.aurotrone.app.ui.design.AuroPanel
import ai.aurotrone.app.ui.design.AuroPlainIconButton
import ai.aurotrone.app.ui.design.AuroPrimaryButton
import ai.aurotrone.app.ui.design.AuroScaffold
import ai.aurotrone.app.ui.design.AuroSecondaryButton
import ai.aurotrone.app.ui.design.AuroTextField
import ai.aurotrone.app.ui.design.AuroTheme
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.lazy.rememberLazyListState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.filled.ArrowBack
import androidx.compose.material.icons.filled.Lock
import androidx.compose.material.icons.filled.Refresh
import androidx.compose.material3.Icon
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.SideEffect
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.derivedStateOf
import androidx.compose.runtime.getValue
import androidx.compose.runtime.key
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.dp
import androidx.lifecycle.Lifecycle
import androidx.lifecycle.LifecycleEventObserver
import androidx.lifecycle.compose.LocalLifecycleOwner
import kotlinx.coroutines.launch

@Composable
internal fun SystemAgentSettingsScreen(
  viewModel: MainViewModel,
  onBack: () -> Unit,
) {
  val state by viewModel.systemAgentChatState.collectAsState()
  val lifecycleOwner = LocalLifecycleOwner.current
  LaunchedEffect(state.access, state.sessionId) { viewModel.refreshSystemAgentChat() }
  DisposableEffect(lifecycleOwner) {
    val observer =
      LifecycleEventObserver { _, event ->
        if (event == Lifecycle.Event.ON_STOP) viewModel.clearSystemAgentChatInput()
      }
    lifecycleOwner.lifecycle.addObserver(observer)
    onDispose {
      lifecycleOwner.lifecycle.removeObserver(observer)
      viewModel.clearSystemAgentChatInput()
    }
  }

  AuroScaffold {
    Column(modifier = Modifier.fillMaxSize(), verticalArrangement = Arrangement.spacedBy(12.dp)) {
      Row(
        modifier = Modifier.fillMaxWidth(),
        verticalAlignment = Alignment.CenterVertically,
      ) {
        AuroPlainIconButton(
          icon = Icons.AutoMirrored.Filled.ArrowBack,
          contentDescription = nativeString("Back"),
          onClick = onBack,
        )
        Text(
          text = nativeString("Aurotrone"),
          style = AuroTheme.type.display,
          color = AuroTheme.colors.text,
          modifier = Modifier.weight(1f),
        )
        Icon(
          imageVector = AuroIcons.Aurotrone,
          contentDescription = null,
          tint = AuroTheme.colors.primary,
          modifier = Modifier.size(24.dp),
        )
      }

      when (state.access) {
        SystemAgentChatAccess.Ready -> {
          key(state.sessionId) {
            SystemAgentConversation(
              state = state,
              onInputChange = viewModel::setSystemAgentChatInput,
              onSend = viewModel::sendSystemAgentChatInput,
              onAnswer = viewModel::answerSystemAgentQuestion,
              onSkip = viewModel::skipSystemAgentQuestion,
              onRestart = viewModel::restartSystemAgentChat,
              onOpenChat = viewModel::openSystemAgentChatHandoff,
            )
          }
        }

        else -> {
          SystemAgentAccessGate(access = state.access)
        }
      }
    }
  }
}

@Composable
private fun SystemAgentAccessGate(access: SystemAgentChatAccess) {
  val title =
    when (access) {
      SystemAgentChatAccess.Disconnected -> nativeString("Gateway Required")
      SystemAgentChatAccess.MissingAdminScope -> nativeString("Full Access Required")
      SystemAgentChatAccess.CheckingGateway -> nativeString("Checking Gateway")
      SystemAgentChatAccess.GatewayUpdateRequired -> nativeString("Gateway Update Required")
      SystemAgentChatAccess.Ready -> ""
    }
  val detail =
    when (access) {
      SystemAgentChatAccess.Disconnected -> nativeString("Connect this phone to a Gateway before opening Aurotrone.")
      SystemAgentChatAccess.MissingAdminScope -> nativeString("Reconnect with operator.admin access to review and change Gateway settings.")
      SystemAgentChatAccess.CheckingGateway -> nativeString("Checking whether this Gateway supports the Aurotrone settings assistant.")
      SystemAgentChatAccess.GatewayUpdateRequired -> nativeString("Update this Gateway to use the Aurotrone settings assistant.")
      SystemAgentChatAccess.Ready -> ""
    }
  AuroPanel(modifier = Modifier.fillMaxWidth()) {
    Column(
      modifier = Modifier.fillMaxWidth().padding(24.dp),
      horizontalAlignment = Alignment.CenterHorizontally,
      verticalArrangement = Arrangement.spacedBy(12.dp),
    ) {
      Icon(
        imageVector = if (access == SystemAgentChatAccess.Disconnected) Icons.Default.Lock else AuroIcons.Aurotrone,
        contentDescription = null,
        tint = AuroTheme.colors.warning,
        modifier = Modifier.size(42.dp),
      )
      Text(text = title, style = AuroTheme.type.title, color = AuroTheme.colors.text)
      Text(
        text = detail,
        style = AuroTheme.type.body,
        color = AuroTheme.colors.textMuted,
        textAlign = TextAlign.Center,
      )
    }
  }
}

private sealed class SystemAgentConversationRow(
  val key: String,
) {
  data object LiveEdge : SystemAgentConversationRow("system-agent-live-edge")

  data object Working : SystemAgentConversationRow("system-agent-working")

  data class Message(
    val message: SystemAgentChatMessage,
  ) : SystemAgentConversationRow(message.id)

  data class Question(
    val messageId: String,
    val question: SystemAgentChatQuestion,
  ) : SystemAgentConversationRow("question:$messageId")
}

@Composable
private fun SystemAgentConversation(
  state: SystemAgentChatState,
  onInputChange: (String) -> Unit,
  onSend: () -> Unit,
  onAnswer: (String, String) -> Unit,
  onSkip: (String) -> Unit,
  onRestart: () -> Unit,
  onOpenChat: () -> Unit,
) {
  val listState = rememberLazyListState()
  val scope = rememberCoroutineScope()
  val showJumpToLatest by remember { derivedStateOf { listState.canScrollBackward } }
  val rows =
    buildList<SystemAgentConversationRow> {
      add(SystemAgentConversationRow.LiveEdge)
      if (state.sending) add(SystemAgentConversationRow.Working)
      // Separate keys keep a retiring question from resizing its immutable message.
      // Reversed item order keeps each question visually below its reply.
      state.messages.asReversed().forEach { message ->
        val approval = message.question?.takeIf { it.id == "operation-approval" }
        message.question?.takeIf { message.id !in state.retiredQuestionIds || approval != null }?.let { question ->
          add(SystemAgentConversationRow.Question(message.id, question))
        }
        val text =
          when {
            approval == null -> message.text
            message.text == approval.question -> ""
            else -> message.text.removeSuffix("\n\n${approval.question}")
          }
        if (text.isNotEmpty()) add(SystemAgentConversationRow.Message(message.copy(text = text)))
      }
    }
  // Preserve a visible message when its preceding transient anchor retires.
  // Keep active navigation in charge; native requests can cancel a scroll.
  SideEffect(rows) {
    if (listState.isScrollInProgress) return@SideEffect
    val visibleItems = listState.layoutInfo.visibleItemsInfo
    val firstKey = visibleItems.firstOrNull { it.index == listState.firstVisibleItemIndex }?.key ?: return@SideEffect
    if (rows.any { it.key == firstKey }) return@SideEffect
    for (item in visibleItems) {
      val index = rows.indexOfFirst { it is SystemAgentConversationRow.Message && it.key == item.key }
      if (index >= 0) {
        listState.requestScrollToItem(index, -item.offset)
        break
      }
    }
  }
  Column(modifier = Modifier.fillMaxSize(), verticalArrangement = Arrangement.spacedBy(10.dp)) {
    LazyColumn(
      state = listState,
      modifier = Modifier.weight(1f),
      reverseLayout = true,
      verticalArrangement = Arrangement.spacedBy(10.dp),
    ) {
      items(rows, key = { it.key }) { row ->
        when (row) {
          SystemAgentConversationRow.LiveEdge -> {
            // A positive-size live edge stays at index zero; native measurement skips zero-size items.
            // Its stable key follows replies, while readers away from it keep their own message key.
            Spacer(Modifier.height(1.dp))
          }

          SystemAgentConversationRow.Working -> {
            Text(nativeString("Aurotrone is working…"), style = AuroTheme.type.caption, color = AuroTheme.colors.textMuted)
          }

          is SystemAgentConversationRow.Message -> {
            SystemAgentMessage(message = row.message)
          }

          is SystemAgentConversationRow.Question -> {
            SystemAgentQuestionCard(
              question = row.question,
              enabled = !state.sending && state.errorText == null && row.messageId !in state.retiredQuestionIds,
              onAnswer = { option -> onAnswer(row.messageId, option.label) },
              onSkip = { onSkip(row.messageId) },
            )
          }
        }
      }
    }
    if (showJumpToLatest) {
      AuroSecondaryButton(
        text = nativeString("Jump to latest"),
        onClick = { scope.launch { listState.animateScrollToItem(0) } },
      )
    }

    state.errorText?.let { error ->
      AuroPanel(modifier = Modifier.fillMaxWidth()) {
        Row(
          modifier = Modifier.fillMaxWidth().padding(12.dp),
          verticalAlignment = Alignment.CenterVertically,
          horizontalArrangement = Arrangement.spacedBy(10.dp),
        ) {
          Text(error, style = AuroTheme.type.caption, color = AuroTheme.colors.warning, modifier = Modifier.weight(1f))
          AuroSecondaryButton(text = nativeString("Restart"), onClick = onRestart, icon = Icons.Default.Refresh)
        }
      }
    }

    state.handoff?.let {
      AuroPanel(modifier = Modifier.fillMaxWidth()) {
        Column(modifier = Modifier.fillMaxWidth().padding(12.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
          Text(nativeString("Aurotrone is ready to continue in your ordinary chat."), style = AuroTheme.type.body, color = AuroTheme.colors.textMuted)
          AuroPrimaryButton(text = nativeString("Open Chat"), onClick = onOpenChat)
        }
      }
    }

    if (state.handoff == null) {
      SystemAgentComposer(
        state = state,
        onInputChange = onInputChange,
        onSend = onSend,
      )
    }
  }
}

@Composable
private fun SystemAgentMessage(message: SystemAgentChatMessage) {
  val user = message.role == SystemAgentChatMessage.Role.User
  Row(
    modifier = Modifier.fillMaxWidth(),
    horizontalArrangement = if (user) Arrangement.End else Arrangement.Start,
  ) {
    Text(
      text = message.text,
      style = AuroTheme.type.body,
      color = AuroTheme.colors.text,
      modifier =
        Modifier
          .fillMaxWidth(if (user) 0.8f else 0.9f)
          .background(if (user) AuroTheme.colors.primary.copy(alpha = 0.14f) else AuroTheme.colors.surfaceRaised, RoundedCornerShape(14.dp))
          .padding(horizontal = 12.dp, vertical = 9.dp),
    )
  }
}

@Composable
private fun SystemAgentQuestionCard(
  question: SystemAgentChatQuestion,
  enabled: Boolean,
  onAnswer: (SystemAgentChatQuestionOption) -> Unit,
  onSkip: () -> Unit,
) {
  AuroPanel(modifier = Modifier.fillMaxWidth()) {
    Column(modifier = Modifier.fillMaxWidth().padding(12.dp), verticalArrangement = Arrangement.spacedBy(9.dp)) {
      Text(question.header.uppercase(), style = AuroTheme.type.caption, color = AuroTheme.colors.text)
      Text(question.question, style = AuroTheme.type.body, color = AuroTheme.colors.text)
      question.options.forEach { option ->
        AuroSecondaryButton(
          text =
            if (option.recommended) {
              nativeString(
                "\$label · \$recommendation",
                option.label,
                nativeString("Recommended"),
              )
            } else {
              option.label
            },
          onClick = { onAnswer(option) },
          enabled = enabled,
        )
        option.description?.let { Text(it, style = AuroTheme.type.caption, color = AuroTheme.colors.textMuted) }
      }
      AuroSecondaryButton(text = nativeString("Skip for now"), onClick = onSkip, enabled = enabled)
    }
  }
}

@Composable
private fun SystemAgentComposer(
  state: SystemAgentChatState,
  onInputChange: (String) -> Unit,
  onSend: () -> Unit,
) {
  Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
    AuroTextField(
      value = state.input,
      onValueChange = onInputChange,
      placeholder =
        if (state.expectsSensitiveReply) {
          nativeString("Enter secret…")
        } else {
          nativeString("Reply to Aurotrone…")
        },
      secret = state.expectsSensitiveReply,
      maxLines = 5,
      enabled = !state.sending && state.errorText == null,
    )
    AuroPrimaryButton(
      text = nativeString("Send"),
      onClick = onSend,
      enabled = state.input.isNotBlank() && !state.sending && state.errorText == null,
    )
  }
}
