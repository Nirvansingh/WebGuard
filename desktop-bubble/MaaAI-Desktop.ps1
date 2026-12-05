# MaaAI Desktop Floating Bubble — Always-On-Top Screen Guard for Windows
# Uses signed built-in Windows .NET WPF + System.Drawing (zero unsigned executables).

$ErrorActionPreference = 'Stop'

Add-Type -AssemblyName PresentationFramework, PresentationCore, WindowsBase, System.Drawing, System.Windows.Forms, System.Net.Http

Add-Type @"
using System;
using System.Runtime.InteropServices;
using System.Text;

public static class MaaWin32 {
    [DllImport("user32.dll")]
    public static extern IntPtr GetForegroundWindow();

    [DllImport("user32.dll", CharSet = CharSet.Unicode)]
    public static extern int GetWindowText(IntPtr hWnd, StringBuilder text, int count);

    public static string GetActiveWindowTitle() {
        IntPtr hwnd = GetForegroundWindow();
        if (hwnd == IntPtr.Zero) return "Desktop";
        StringBuilder sb = new StringBuilder(256);
        int len = GetWindowText(hwnd, sb, sb.Capacity);
        return len > 0 ? sb.ToString() : "Desktop";
    }
}
"@

$scriptDir = Split-Path -Parent $MyInvocation.MyCommand.Path
$configPath = Join-Path $scriptDir 'config.json'
$apiUrl = 'https://webguard-self.vercel.app/api/advise'
if (Test-Path $configPath) {
    try {
        $cfg = Get-Content $configPath -Raw | ConvertFrom-Json
        if ($cfg.apiUrl -and ($cfg.apiUrl -match '^https?://')) {
            $apiUrl = $cfg.apiUrl.Trim()
        }
    } catch {
        # Fallback cleanly to default URL
    }
}

[xml]$xaml = @"
<Window xmlns="http://schemas.microsoft.com/winfx/2006/xaml/presentation"
        xmlns:x="http://schemas.microsoft.com/winfx/2006/xaml"
        Title="MaaAI Bubble"
        WindowStyle="None"
        AllowsTransparency="True"
        Background="Transparent"
        Topmost="True"
        ResizeMode="NoResize"
        SizeToContent="WidthAndHeight"
        ShowInTaskbar="True">
  <StackPanel Orientation="Vertical" HorizontalAlignment="Center" Margin="6">
    <!-- Expandable Response Card (hidden in idle state) -->
    <Border x:Name="CardPanel"
            Visibility="Collapsed"
            Width="370"
            Background="#FFFFFF"
            BorderBrush="#E4E4E0"
            BorderThickness="1"
            CornerRadius="14"
            Padding="14"
            Margin="0,0,0,8">
      <Border.Effect>
        <DropShadowEffect BlurRadius="22" ShadowDepth="4" Opacity="0.18" Color="#18181B"/>
      </Border.Effect>
      <StackPanel>
        <Grid Margin="0,0,0,8">
          <Grid.ColumnDefinitions>
            <ColumnDefinition Width="*"/>
            <ColumnDefinition Width="Auto"/>
            <ColumnDefinition Width="Auto"/>
          </Grid.ColumnDefinitions>
          <StackPanel Orientation="Horizontal" VerticalAlignment="Center">
            <Ellipse x:Name="CardStatusDot" Width="10" Height="10" Fill="#22C55E" Margin="0,0,7,0"/>
            <TextBlock Text="MaaAI Screen Bodyguard" FontWeight="Bold" FontSize="13" Foreground="#18181B"/>
          </StackPanel>
          <Button x:Name="MinimizeBtn" Grid.Column="1" Content="—" Background="Transparent" BorderThickness="0" Foreground="#52525B" FontSize="13" Padding="6,0" Cursor="Hand"/>
          <Button x:Name="QuitBtn" Grid.Column="2" Content="×" Background="Transparent" BorderThickness="0" Foreground="#DC2626" FontWeight="Bold" FontSize="16" Padding="6,0" Cursor="Hand" ToolTip="Quit MaaAI Bubble"/>
        </Grid>

        <Border Background="#F4F4F2" BorderBrush="#E4E4E0" BorderThickness="1" CornerRadius="10" Padding="10" Margin="0,0,0,8">
          <StackPanel>
            <TextBlock x:Name="AnswerText" Text="Click Scan Screen to capture and check what is on your screen." TextWrapping="Wrap" FontSize="12.5" Foreground="#18181B" LineHeight="18"/>
            <TextBlock x:Name="MetaText" Text="" TextWrapping="Wrap" FontSize="10.5" Foreground="#52525B" Margin="0,5,0,0"/>
          </StackPanel>
        </Border>

        <WrapPanel Margin="0,0,0,8">
          <Button x:Name="ChipSafe" Content="Is this safe?" Background="#FFFFFF" BorderBrush="#D4D4D8" BorderThickness="1" Padding="9,4" Margin="0,0,5,5" FontSize="11" Cursor="Hand"/>
          <Button x:Name="ChipDownload" Content="Should I download/click?" Background="#FFFFFF" BorderBrush="#D4D4D8" BorderThickness="1" Padding="9,4" Margin="0,0,5,5" FontSize="11" Cursor="Hand"/>
          <Button x:Name="ChipScam" Content="Is this a scam?" Background="#FFFFFF" BorderBrush="#D4D4D8" BorderThickness="1" Padding="9,4" Margin="0,0,0,5" FontSize="11" Cursor="Hand"/>
        </WrapPanel>

        <Grid>
          <Grid.ColumnDefinitions>
            <ColumnDefinition Width="*"/>
            <ColumnDefinition Width="Auto"/>
          </Grid.ColumnDefinitions>
          <TextBox x:Name="QuestionBox" Text="Is this safe?" Padding="8,6" FontSize="12" BorderBrush="#D4D4D8" BorderThickness="1" MaxLength="300"/>
          <Button x:Name="SnapAskBtn" Grid.Column="1" Content="Snap &amp; Ask" Background="#18181B" Foreground="#FFFFFF" BorderThickness="0" Padding="11,6" Margin="6,0,0,0" FontSize="12" FontWeight="SemiBold" Cursor="Hand"/>
        </Grid>
      </StackPanel>
    </Border>

    <!-- Quiet Always-On-Top Floating Pill -->
    <Border x:Name="PillBorder"
            HorizontalAlignment="Center"
            Background="#18181B"
            BorderBrush="#27272A"
            BorderThickness="1"
            CornerRadius="20"
            Padding="14,8"
            Cursor="Hand">
      <Border.Effect>
        <DropShadowEffect BlurRadius="16" ShadowDepth="3" Opacity="0.28" Color="#000000"/>
      </Border.Effect>
      <StackPanel Orientation="Horizontal" VerticalAlignment="Center">
        <Ellipse x:Name="PillDot" Width="9" Height="9" Fill="#22C55E" Margin="0,0,8,0"/>
        <TextBlock Text="MaaAI" Foreground="#FAF9F6" FontWeight="SemiBold" FontSize="13"/>
      </StackPanel>
    </Border>
  </StackPanel>
</Window>
"@

$reader = New-Object System.Xml.XmlNodeReader $xaml
$window = [Windows.Markup.XamlReader]::Load($reader)

$cardPanel = $window.FindName('CardPanel')
$pillBorder = $window.FindName('PillBorder')
$pillDot = $window.FindName('PillDot')
$cardStatusDot = $window.FindName('CardStatusDot')
$answerText = $window.FindName('AnswerText')
$metaText = $window.FindName('MetaText')
$questionBox = $window.FindName('QuestionBox')
$snapAskBtn = $window.FindName('SnapAskBtn')
$minimizeBtn = $window.FindName('MinimizeBtn')
$quitBtn = $window.FindName('QuitBtn')
$chipSafe = $window.FindName('ChipSafe')
$chipDownload = $window.FindName('ChipDownload')
$chipScam = $window.FindName('ChipScam')

# Position near bottom-center of primary work area
$workArea = [System.Windows.SystemParameters]::WorkArea
$window.Add_Loaded({
    $window.Left = $workArea.Left + ($workArea.Width - $window.ActualWidth) / 2
    $window.Top = $workArea.Bottom - $window.ActualHeight - 16
})

$script:httpClient = New-Object System.Net.Http.HttpClient
$script:httpClient.Timeout = [TimeSpan]::FromSeconds(12)
$script:activeTask = $null
$script:isBusy = $false

$pollTimer = New-Object System.Windows.Threading.DispatcherTimer
$pollTimer.Interval = [TimeSpan]::FromMilliseconds(60)
$pollTimer.Add_Tick({
    if ($null -eq $script:activeTask) { return }
    if (-not $script:activeTask.IsCompleted) { return }

    $pollTimer.Stop()
    $task = $script:activeTask
    $script:activeTask = $null
    $script:isBusy = $false
    $snapAskBtn.IsEnabled = $true

    try {
        if ($task.IsFaulted -or $task.IsCanceled) {
            $answerText.Text = "Could not reach MaaAI server ($apiUrl). Check your internet or Vercel URL."
            $metaText.Text = "Offline fallback"
            return
        }
        $resp = $task.Result
        $jsonBody = $resp.Content.ReadAsStringAsync().GetAwaiter().GetResult()
        $parsed = $jsonBody | ConvertFrom-Json
        if ($parsed.available -and $parsed.text) {
            $answerText.Text = [string]$parsed.text
            $metaText.Text = "Analyzed desktop screen via $($parsed.model)"
            $lower = ([string]$parsed.text).ToLowerInvariant()
            $looksRisky = $lower -match '(scam|phish|do not|unsafe|danger|avoid|malicious|suspicious|cancel)'
            $color = if ($looksRisky) { '#DC2626' } else { '#22C55E' }
            $pillDot.Fill = $color
            $cardStatusDot.Fill = $color
        } else {
            $reason = if ($parsed.reason) { [string]$parsed.reason } elseif ($parsed.error) { [string]$parsed.error } else { 'AI unavailable.' }
            $answerText.Text = "Screen captured cleanly, but server AI returned: $reason"
            $metaText.Text = "Endpoint: $apiUrl"
        }
    } catch {
        $answerText.Text = "Error parsing server response. Please try again."
        $metaText.Text = ""
    }
})

function Capture-DesktopScreenshotBase64 {
    $bounds = [System.Windows.Forms.Screen]::PrimaryScreen.Bounds
    $bmp = New-Object System.Drawing.Bitmap($bounds.Width, $bounds.Height)
    $g = [System.Drawing.Graphics]::FromImage($bmp)
    try {
        $g.CopyFromScreen($bounds.Location, [System.Drawing.Point]::Empty, $bounds.Size)
        $maxW = 1280
        $targetBmp = $bmp
        if ($bounds.Width -gt $maxW) {
            $newH = [int][Math]::Round($bounds.Height * ($maxW / $bounds.Width))
            $scaled = New-Object System.Drawing.Bitmap($maxW, $newH)
            $sg = [System.Drawing.Graphics]::FromImage($scaled)
            $sg.InterpolationMode = [System.Drawing.Drawing2D.InterpolationMode]::HighQualityBicubic
            $sg.DrawImage($bmp, 0, 0, $maxW, $newH)
            $sg.Dispose()
            $targetBmp = $scaled
        }

        $codec = [System.Drawing.Imaging.ImageCodecInfo]::GetImageEncoders() | Where-Object { $_.MimeType -eq 'image/jpeg' } | Select-Object -First 1
        $encParams = New-Object System.Drawing.Imaging.EncoderParameters(1)
        $encParams.Param[0] = New-Object System.Drawing.Imaging.EncoderParameter([System.Drawing.Imaging.Encoder]::Quality, [long]65)

        $ms = New-Object System.IO.MemoryStream
        $targetBmp.Save($ms, $codec, $encParams)
        $bytes = $ms.ToArray()
        $ms.Dispose()
        if ($targetBmp -ne $bmp) { $targetBmp.Dispose() }
        return [Convert]::ToBase64String($bytes)
    } finally {
        $g.Dispose()
        $bmp.Dispose()
    }
}

function Invoke-ScreenSnapAndAsk([string]$qText) {
    if ($script:isBusy) { return }
    $script:isBusy = $true
    $snapAskBtn.IsEnabled = $false

    $cleanQ = if ([string]::IsNullOrWhiteSpace($qText)) { 'Is this safe?' } else { $qText.Trim() }
    if ($cleanQ.Length -gt 300) { $cleanQ = $cleanQ.Substring(0, 300) }
    $questionBox.Text = $cleanQ

    $answerText.Text = 'Capturing screen and asking MaaAI...'
    $metaText.Text = ''

    # Hide bubble briefly so it doesn't cover the user's active screen
    $prevBottom = $window.Top + $window.ActualHeight
    $window.Opacity = 0
    [System.Windows.Forms.Application]::DoEvents()
    Start-Sleep -Milliseconds 80

    $activeTitle = [MaaWin32]::GetActiveWindowTitle()
    $b64 = Capture-DesktopScreenshotBase64

    $cardPanel.Visibility = 'Visible'
    $window.UpdateLayout()
    $newTop = [Math]::Max($workArea.Top + 8, $prevBottom - $window.ActualHeight)
    $window.Top = $newTop
    $window.Opacity = 1

    $payloadObj = @{
        mode = 'screen_qa'
        question = $cleanQ
        facts = @{
            platform = 'windows_desktop'
            windowTitle = $activeTitle
        }
        screenshotBase64Jpeg = $b64
    }
    $jsonPayload = $payloadObj | ConvertTo-Json -Depth 4 -Compress
    $content = New-Object System.Net.Http.StringContent($jsonPayload, [System.Text.Encoding]::UTF8, 'application/json')
    $script:activeTask = $script:httpClient.PostAsync($apiUrl, $content)
    $pollTimer.Start()
}

function Collapse-Card {
    $prevBottom = $window.Top + $window.ActualHeight
    $cardPanel.Visibility = 'Collapsed'
    $window.UpdateLayout()
    $window.Top = [Math]::Min($workArea.Bottom - $window.ActualHeight - 8, $prevBottom - $window.ActualHeight)
}

# Draggable pill without accidental click firing on drag
$script:isDragging = $false
$script:didDrag = $false
$script:dragStartScreen = New-Object System.Windows.Point(0, 0)
$script:winStartPos = New-Object System.Windows.Point(0, 0)

$pillBorder.Add_MouseLeftButtonDown({
    param($s, $e)
    $script:isDragging = $true
    $script:didDrag = $false
    $script:dragStartScreen = $window.PointToScreen($e.GetPosition($window))
    $script:winStartPos = New-Object System.Windows.Point($window.Left, $window.Top)
    $pillBorder.CaptureMouse() | Out-Null
})

$pillBorder.Add_MouseMove({
    param($s, $e)
    if (-not $script:isDragging) { return }
    $cur = $window.PointToScreen($e.GetPosition($window))
    $dx = $cur.X - $script:dragStartScreen.X
    $dy = $cur.Y - $script:dragStartScreen.Y
    if ([Math]::Abs($dx) -gt 4 -or [Math]::Abs($dy) -gt 4) {
        $script:didDrag = $true
        $window.Left = $script:winStartPos.X + $dx
        $window.Top = $script:winStartPos.Y + $dy
    }
})

$pillBorder.Add_MouseLeftButtonUp({
    if (-not $script:isDragging) { return }
    $script:isDragging = $false
    $pillBorder.ReleaseMouseCapture()
    if (-not $script:didDrag) {
        if ($cardPanel.Visibility -eq 'Visible') {
            Collapse-Card
        } else {
            Invoke-ScreenSnapAndAsk $questionBox.Text
        }
    }
})

$minimizeBtn.Add_Click({ Collapse-Card })
$quitBtn.Add_Click({ $window.Close() })
$snapAskBtn.Add_Click({ Invoke-ScreenSnapAndAsk $questionBox.Text })
$chipSafe.Add_Click({ Invoke-ScreenSnapAndAsk 'Is this safe?' })
$chipDownload.Add_Click({ Invoke-ScreenSnapAndAsk 'Should I download or click this?' })
$chipScam.Add_Click({ Invoke-ScreenSnapAndAsk 'Is this a scam or phishing?' })

$questionBox.Add_KeyDown({
    param($s, $e)
    if ($e.Key -eq 'Return') {
        Invoke-ScreenSnapAndAsk $questionBox.Text
    }
})

$window.Add_Closed({
    $pollTimer.Stop()
    $script:httpClient.Dispose()
})

$window.ShowDialog() | Out-Null
