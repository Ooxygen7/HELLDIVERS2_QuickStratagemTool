using System;
using System.Reflection;
using System.Windows;
using System.Windows.Controls;
using System.Windows.Media;
using System.Windows.Media.Animation;
using System.Windows.Media.Imaging;
using System.Windows.Shapes;

namespace Hd2.Setup
{
    internal static class DriftWall
    {
        // Each atlas column contains one seamless cycle of four stratagem icons.
        public static void Attach(Window window, Canvas plane)
        {
            var scene = (Grid)window.FindName("Scene");
            scene.SizeChanged += delegate {
                scene.Clip = new RectangleGeometry(new Rect(scene.RenderSize), 16, 16);
            };
            BitmapSource atlas;
            using (var stream = Assembly.GetExecutingAssembly().GetManifestResourceStream("StratagemWall.png"))
                atlas = new PngBitmapDecoder(stream, BitmapCreateOptions.None, BitmapCacheOption.OnLoad).Frames[0];
            const int width = 96, cycle = 384;
            int columns = atlas.PixelWidth / width;
            var transforms = new TranslateTransform[columns];
            for (int c = 0; c < columns; c++)
            {
                var strip = new CroppedBitmap(atlas, new Int32Rect(c * width, 0, width, cycle));
                var brush = new ImageBrush(strip) {
                    ViewportUnits = BrushMappingMode.Absolute, Viewport = new Rect(0, 0, width, cycle),
                    TileMode = TileMode.Tile
                };
                brush.Freeze();
                transforms[c] = new TranslateTransform();
                var track = new Rectangle {Width=width, Fill=brush, RenderTransform=transforms[c]};
                Canvas.SetLeft(track, c * 104);
                plane.Children.Add(track);
            }
            Action sync = delegate {
                for (int c = 0; c < columns; c++)
                {
                    ((Rectangle)plane.Children[c]).Height = Math.Max(1, plane.ActualHeight) + cycle * 2;
                    double phase = -cycle * (.37 * c % 1);
                    var move = transforms[c];
                    move.BeginAnimation(TranslateTransform.YProperty, null);
                    move.Y = phase - (c % 2 == 0 ? 0 : cycle);
                    if (window.WindowState == WindowState.Minimized || !SystemParameters.ClientAreaAnimation
                        || SystemParameters.HighContrast) continue;
                    double speed = 12 * (1 + .45 * (2 * ((c * .6180339887 + .35) % 1) - 1));
                    move.BeginAnimation(TranslateTransform.YProperty, new DoubleAnimation(move.Y,
                        move.Y + (c % 2 == 0 ? -cycle : cycle), TimeSpan.FromSeconds(cycle / speed)) {
                            RepeatBehavior = RepeatBehavior.Forever
                        });
                }
            };
            plane.SizeChanged += delegate { sync(); };
            window.StateChanged += delegate { sync(); };
            System.ComponentModel.PropertyChangedEventHandler settings = delegate { sync(); };
            SystemParameters.StaticPropertyChanged += settings;
            window.Closed += delegate { SystemParameters.StaticPropertyChanged -= settings; };
        }
    }
}
